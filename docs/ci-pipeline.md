# Secure delivery pipeline

Every change is tested, scanned and, once merged, released as a signed image.
Workflow: [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)

```mermaid
flowchart LR
  PR[Pull request or push to main] --> T[Tests<br/>files and Postgres]
  PR --> S[SonarQube<br/>quality gate]
  PR --> I[Build, start, Trivy scan<br/>amd64 and arm64]
  T & S & I --> G{Push to main,<br/>all passed?}
  G -- no --> X[Stop]
  G -- yes --> P[Push to GHCR<br/>sign, attach SBOM, verify]
```

## Decisions

| Decision | Why |
|---|---|
| npm is removed from the final image | The app only needs `node`. npm's own packages carried the image's one critical vulnerability and most of the high ones. |
| The scanned file is the file that is published | Building again after the scan could release something that was never scanned. |
| Actions and Trivy are locked to a commit or digest | A tag can be moved to other code. This happened to Trivy's action in March 2026 ([advisory](https://github.com/aquasecurity/trivy/security/advisories/GHSA-69fq-xp46-6x23)). |
| Signing uses the workflow's identity (keyless) | There is no private key to store or leak. |
| High and critical issues block, but only when a fix exists | A gate that nobody can pass gets switched off. Issues without a fix are still listed in every run. |
| The images that staging and production run are scanned every day ([`image-scan.yml`](../.github/workflows/image-scan.yml)) | A clean image can get a new CVE after it was built. The live demo on Render builds its own image and is not covered. |
| Alpine packages are updated during the build | Alpine often has a fix before the `node` image is built again. The layer is rebuilt at least once a day. |
| Packages are installed with `--ignore-scripts` | A hijacked npm package usually attacks through its install script. This app needs none of them. |
| `main` is protected | All five checks must pass before a merge, for the owner too. |
| Pull requests get read-only access | Only the publish job, on `main`, can write packages or sign. |

## Results

| Measure | Before | After |
|---|---|---|
| Critical vulnerabilities in the image | 1 | 0 |
| High vulnerabilities in the image | 39 | 0 |
| Image build (amd64), empty cache and then a full cache | 42 s | 9 s |

A pull request now takes about 3 minutes (2m 50s). SonarQube is the slowest check; the others run beside it. A release from `main` takes a little over 4 minutes (4m 04s and 4m 18s).

Measured with Trivy 0.69.3 on the arm64 image on 23 Dec 2026, image build times from one run each. Removing npm took high from 39 to 3. Updating the Alpine packages removed the last 3 on 28 Dec 2026, all from one busybox issue (CVE-2026-124747). New vulnerabilities are published daily, so later scans will differ.

## SonarQube vulnerabilities

The first scan of the existing code reported 7. Five are fixed and two are kept on purpose:

| Finding | Decision |
|---|---|
| SHA-1 in `server/brain.js` | Fixed: SHA-256. It was only a cache key, so this was not exploitable. |
| Install scripts allowed in `Dockerfile` (2) | Fixed: `--ignore-scripts`. |
| Server text written to the log in `scripts/keep-alive.mjs` (2) | Fixed: control characters are removed. |
| Default database password in `docker-compose.yml` | Kept: local use only, the port is open only on 127.0.0.1, and the app must start without a `.env` file. A real deployment sets `POSTGRES_PASSWORD`. |
| Draft saved in browser storage in `src/screens/Today.jsx` | Kept: it is the user's own draft in their own browser tab, and it is checked against the current khata before use. |

## Check a published image

```bash
cosign verify ghcr.io/iabhinavrajput/hisaab-bolo@sha256:<digest> \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-identity https://github.com/iabhinavrajput/hisaab-bolo/.github/workflows/ci.yml@refs/heads/main
```

## SonarQube setup (once)

1. Sign in to sonarcloud.io with GitHub and import this repository.
2. Turn off Automatic Analysis for the project; the workflow does the analysis.
3. Check that both keys in `sonar-project.properties` match the project.
4. Create a token and save it as the repository secret `SONAR_TOKEN`.

Until the secret exists, the scan is skipped with a warning.

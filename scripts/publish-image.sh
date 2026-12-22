#!/usr/bin/env bash
# Pushes the already scanned images as one multi-platform image, signs it, attaches SBOMs.
# usage: publish-image.sh <local image> <registry/repo> <tag> <dir with image-amd64, image-arm64>
# COSIGN_ARGS adds options to cosign (used to test this script without GitHub).
set -euo pipefail
image=$1 repo=$2 tag=$3 dir=$4
read -ra extra <<< "${COSIGN_ARGS:-}"

digest_of() { docker buildx imagetools inspect "$1" --format '{{.Manifest.Digest}}'; }

refs=()
for arch in amd64 arm64; do
  docker load -i "$dir/image-$arch/image.tar.gz"
  docker tag "$image" "$repo:$tag-$arch"
  docker push -q "$repo:$tag-$arch"
  ref="$repo@$(digest_of "$repo:$tag-$arch")"
  cosign attest --yes ${extra[@]+"${extra[@]}"} --type cyclonedx --predicate "$dir/image-$arch/sbom.json" "$ref"
  refs+=("$ref")
done

docker buildx imagetools create -t "$repo:$tag" "${refs[@]}"
# Sign the digest, not the tag: a tag can be moved later. --recursive also signs both platforms.
echo "$repo@$(digest_of "$repo:$tag")" > "$dir/digest"
cosign sign --yes ${extra[@]+"${extra[@]}"} --recursive "$(cat "$dir/digest")"

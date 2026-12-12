// How a sentence should sound: shared by the app (to ask for it) and the server (to warm its cache).
export function moodOf(text) {
  const s = String(text || '');
  if (/चोट|injur|अस्पताल|112/i.test(s)) return 'concern';
  if (/माफ़|समझ नहीं|सुनाई नहीं|नहीं हुआ|नहीं पहुँ|इंटरनेट नहीं|गड़बड़|गलत|not understood|didn.t hear|sorry|no internet|did not go|not saved|not valid|काम नहीं करता/i.test(s)) return 'sorry';
  if (/सेव हो गया|जुड़ गए|भुगतान दर्ज|हो गया।|मान लिया|देख लिया|saved|added|payment saved|done\.|accepted/i.test(s)) return 'happy';
  return 'warm';
}

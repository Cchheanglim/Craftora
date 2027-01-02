# Privacy policy

Craftora doesn't send any information to other networked systems unless you use a feature that needs it, and it has no tracking or analytics.

These are the only times Craftora goes online:

- **Links you fetch or export.** When you paste a link, Craftora asks that website (through
  yt-dlp) for the video, and downloads it when you export. Like any web request, the website
  sees your IP address.
- **Signing in to a website.** When a link needs a login, Craftora can open the website in its
  own small browser window, separate from your browser. Logins made there are kept on your PC,
  inside Craftora, and are only sent to the website they belong to, when you fetch from it.
  When no video is found at a link, Craftora may open its page in that window out of sight to look.
  Settings → Privacy shows when each of those websites was last used; that time stays on your PC
  too. **Log out of all** (Settings → Privacy) removes the logins and the times.
- **Pictures of fetched videos.** When you fetch a video, Craftora downloads its picture once and
  keeps a small copy on your PC for History, Media, Projects and Exports. (Videos fetched with
  version 0.3.0 or earlier still load their picture from the website each time.)
- **"Is this link safe?"** Only when you click **Check** next to the link box or under Settings →
  Privacy: Craftora sends VirusTotal the website's name (for example `youtube.com`), never the full
  link, using the VirusTotal key you added in Settings → Privacy (kept in Windows Credential
  Manager; adding it sends it to VirusTotal once to see that it works). VirusTotal's
  [terms and privacy policy](https://www.virustotal.com/gui/terms-of-service) apply.
- **A proxy, if you set one.** In Settings → Network you can enter an HTTP proxy. Fetching,
  downloads, previews, pictures, captions, the speech model, the AI eraser, "Is this link safe?" and the AI
  assistant then connect through it, so websites see the proxy's address instead of yours; Craftora's
  own window (signing in, some previews and pictures) uses it after a restart. If the proxy stops
  working, those connections fail instead of going direct. **Check** asks Cloudflare
  (`www.cloudflare.com/cdn-cgi/trace`) which address it sees, only when you click it.
- **Captions made from the sound.** Craftora listens to a video's sound and writes captions on
  your PC; the sound isn't sent anywhere. Before listening to a sound 30 s to 15 min long,
  Craftora asks `lrclib.net` whether it's a song with timed lyrics, sending only the video's name
  (its title or file name), and listens when the song isn't found;
  lrclib.net's own terms apply. The first time Craftora listens to a sound, it downloads the speech model
  you picked (148 to 574 MB) and two small helper models from Hugging Face. "Make lyrics from the song" also
  downloads a model (67 MB) that takes the music out, the first time.
- **The Remove brush.** The Image editor's Remove brush works on your PC; your photos aren't sent
  anywhere. It needs an AI eraser (208 MB), which Craftora downloads from Hugging Face once, only
  after you say yes. You can delete it in Settings → Privacy. With it comes the AI of AI sharpen, if it isn't there yet.
- **Cutting out the background.** It works on your PC; your photos aren't sent anywhere. The first time you use it,
  Craftora downloads its AI model from Hugging Face (115 MB, once).
- **AI sharpen.** It works on your PC; your pictures aren't sent anywhere. The first time you use it, Craftora downloads its AI
  from Qualcomm AI Hub, which publishes it (62 MB, once).
- **Text fonts.** The fonts of the text styles come with Craftora. It downloads any other from the Google Fonts
  collection on GitHub the first time the font list shows it or a text uses it, and keeps it on your PC. Your text isn't sent.
- **Things you bring in from a website.** When you drop a picture, GIF or sound from your browser into
  Craftora, or paste a link to one, it downloads it from that website.
- **Updating yt-dlp.** Once a week Craftora asks GitHub for the newest yt-dlp, the program that reads links, and
  downloads it, so links keep working. The **Update yt-dlp** button does it right away.
- **The AI assistant.** It is off until you add your own API key for Google Gemini, OpenAI
  (ChatGPT) or Anthropic (Claude). Each message you send goes to the service you picked, and only
  to it, together with a text description of your timeline (clip names, times, settings and the
  words in text and caption clips; never the media files or where they are on your PC). That
  service's terms apply: [Gemini API terms](https://ai.google.dev/gemini-api/terms),
  [OpenAI terms](https://openai.com/policies/), [Anthropic terms](https://www.anthropic.com/legal).
  Keys are stored in Windows Credential Manager and never leave your PC except to that service.
  You can remove a key at any time. Instead of a key, you can pick an AI program or local AI
  server already on your PC (such as Claude Code or Ollama). Then that program gets the same text
  and sends it on to its own AI service, under that service's terms; Craftora doesn't send it
  anywhere else. Craftora only connects to AI servers on your own PC.
- **Update checks.** Craftora asks GitHub whether a newer version exists when it starts. Turn
  this off in Settings → General or check by hand instead. The
  request carries no personal information beyond what any web request does. Copies from the
  Microsoft Store don't do this; the Store updates them.

Files you import from your PC are never uploaded. Projects, settings and export history stay
in your Windows user folder.

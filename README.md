# Beatroom

## არსებული Render Node სერვისი

იმავე დომენზე frontend-ისა და backend-ის გასაშვებად გამოიყენე ერთი Node Web Service. Build Command არის `npm ci --include=dev && npm run build`, Start Command არის `npm start`. Environment-ში მიუთითე `ENABLE_YOUTUBE_STREAM=1` და აირჩიე **Save, rebuild, and deploy**. Render-ის გარემოში postbuild აყენებს yt-dlp-ს, EJS-ს და Deno-ს პროექტის .media საქაღალდეში და ამოწმებს FFmpeg-ს. გამოიყენე ერთი ინსტანსი. იმავე დომენზე VITE_ROOM_SERVER_ORIGIN და PUBLIC_ORIGIN შეგიძლია ცარიელი დატოვო.

შექმენი ოთახი, აირჩიე **სტრიმი**, ჩასვი ბმული და დააჭირე **არჩევა**. მეორე ტელეფონზე გახსენი QR. ორივეზე ჩართე ხმა და დაელოდე **მზადაა 2 / 2**. დააჭირე **საერთო სტარტი (ყველა ტელეფონი)**. ქსელის შეფერხებისას შეგიძლია დაიწყო მხოლოდ მზადმყოფი მონაწილეებით.

## YouTube-ის პროგრესული აუდიო · სატესტო გაშვება

სერვერზე საჭიროა Node, Python 3.12, yt-dlp, Deno და FFmpeg. მათ მოსამზადებლად პროექტის ძირში დევს Dockerfile. სტრიმი ჩაირთვება მხოლოდ სერვერის გარემოს ცვლადით `ENABLE_YOUTUBE_STREAM=1`. გამოიყენე შესაბამისი ნებართვის მქონე წყაროები. YouTube-ის ხელმისაწვდომობა შეიძლება ჰოსტინგის ქსელზე იყოს დამოკიდებული.

### Render + Vercel

1. ატვირთე განახლებული პროექტი Git-ში. Render-ზე შექმენი **New → Web Service** იმავე რეპოზიტორიიდან. აირჩიე **Docker**, პროექტის ძირი და `./Dockerfile`. Image build-სა და Start-ს Dockerfile მართავს. გამოიყენე ერთი ინსტანსი. ტესტისთვის გამოყავი მინიმუმ 1 GiB RAM, 2 GiB უკეთეს მარაგს ტოვებს.
2. Environment-ში მიუთითე `ENABLE_YOUTUBE_STREAM=1`. Health Check Path არის `/healthz`. თუ ორივე ტელეფონზე პირდაპირ Render-ის საიტს გახსნი, დატოვე `PUBLIC_ORIGIN` ცარიელი. ეს ყველაზე მოკლე გზაა ორი ქსელიდან საცდელად.
3. Vercel-ის ცალკე frontend-ის შემთხვევაში Render-ზე `PUBLIC_ORIGIN` უნდა იყოს Vercel-ის Production origin, ხოლო Vercel-ზე `VITE_ROOM_SERVER_ORIGIN` ახალი Docker სერვერის HTTPS origin. ორივე მისამართი მიუთითე ბოლო /-ის გარეშე. ხელახლა ააწყვე frontend და ორივე ტელეფონზე გახსენი ერთი Production დომენი.
4. შექმენი ახალი ოთახი. აირჩიე **სტრიმი**, ჩასვი ჩვეულებრივი YouTube ბმული და დააჭირე **არჩევა**. ჩანართი **YouTube** ხილულ iframe-ს იყენებს. თუ სტრიმის ჩანართი არ ჩანს, გადაამოწმე WebSocket სერვერის ვერსია და გარემოს ცვლადი.
5. გაუზიარე QR სტუმარს. ორივე ტელეფონზე დააჭირეთ **ხმის ჩართვა ამ ტელეფონზე** და დატოვეთ გვერდი ხილული. როდესაც მასპინძელთან გამოჩნდება **მზადაა 2 / 2**, დააჭირე **ყველასთვის დაკვრა**. თუ ყველა მზადაა, სტარტი 800 ms-ით ადრე ცხადდება. სხვა შემთხვევაში გამოიყენება ოთახის სტანდარტული 1800 ms. დაგვიანებული სტუმარი თავის ბუფერს ავსებს და მიმდინარე პოზიციაზე ერთვება.

ლოკალურად Docker-ის შემთხვევაში გამოიყენე `docker build -t beatroom .` და `docker run --rm -p 3000:3000 -e ENABLE_YOUTUBE_STREAM=1 beatroom`. ალტერნატიულად გაუშვი ქვემოთ მოცემული Python გარემოს ინსტალაცია, დაამატე Deno PATH-ზე და PowerShell-ში შეასრულე

```powershell
npm ci --include=dev
npm run build
$env:STREAM_PYTHON = (Resolve-Path .venv/Scripts/python.exe).Path
$env:FFMPEG_PATH = (& $env:STREAM_PYTHON -c "import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())")
$env:ENABLE_YOUTUBE_STREAM = "1"
npm start
```

სატესტო პროფილი ერთ აქტიურ სტრიმინგის ოთახს ემსახურება. სერვერი ამზადებს 48 kHz stereo PCM-ს, თითო სეგმენტი 500 ms და 96 000 ბაიტია. წინსწრება მაქსიმუმ 20 წამია, შენახულია დაახლოებით 6 წამი ისტორიაც. კლიენტი 5 წამს ელოდება (მოკლე ფინალზე დარჩენილ ნაწილს), შემდეგ დაახლოებით 12 წამს ინარჩუნებს. ჩამოტვირთვა თითო ტელეფონზე დაახლოებით 1.54 Mbps-ია. ბოლო მონაწილის გასვლიდან 30 წამში სტრიმი თავისუფლდება. ტრეკის დასრულების ან წყაროს შეცდომის შემდეგ ხელახლა ჩასვი ბმული. თავისუფალი გადახვევა ისტორიის გარეთ ამ რეჟიმს არ აქვს. გარემოს ცვლადის გამორთვა და სერვერის გადატვირთვა სტრიმის ჩანართს მოხსნის.

## დიაგნოსტიკა და ბუფერის ტესტი

ორივე ტელეფონზე გახსენი ოთახი და დიაგნოსტიკაში დააჭირე **გაზომვის დაწყება**. მასპინძელმა შემდეგ აირჩიოს ტრეკი. ჩაიწერე ერთი და იგივე ათწუთიანი მონაკვეთი ჯერ ფაილით და შემდეგ შესაბამისი ვიდეოთი. შეინარჩუნე მოწყობილობების განლაგება, ქსელები და ხმის დონე. ორივეგან ცალ-ცალკე შეაფასე პირველი დარტყმა, შუაში შემოსვლა და უწყვეტი დაკვრა. პირველ ცდაში მოერიდე ხელით კორექციას. დააჭირე **გაზომვის შეჩერება** და **JSON ექსპორტი** თითოეულ ტელეფონზე გვერდის დახურვამდე. ლოგი ლოკალურია, მაქსიმუმ 18 000 ჩანაწერით. ახალი გაზომვა წინას ცვლის.

ჩანაწერები შეადარე serverMs და roomVersion ველებით. localMs თითოეული გვერდის მონოტონური დროა. trackGeneration ამ კლიენტზე ტრეკის პირველად ნახვის ვერსიაა. estimatedOffsetMs არის პლეერი მინუს სამიზნე. ფაილისთვის bufferAheadSec დეკოდირებული დარჩენილი დროა, YouTube-ისთვის უცნობია. underruns უცნობია ორივეგან. Play-დან სტარტამდე დრო მასპინძელზე ითვლება. ფაილისთვის გამოიყენება დაგეგმილი გამოსვლის შეფასება, ვიდეოსთვის პირველი PLAYING დაკვირვება. არჩევიდან დრო მოიცავს მომხმარებლის ლოდინსაც. მიკროფონის გარეშე ფიზიკური აცდენა მოსმენით შეაფასე.

იზოლირებული CLI ექსპერიმენტისთვის გამოიყენე Python 3.12 და PATH-ზე Deno 2.9.9. Windows PowerShell-ში პროექტის ძირიდან გაუშვი

```powershell
py -3.12 -m venv .venv
.venv\Scripts\python.exe -m pip install -r tools/requirements-probe.txt
.venv\Scripts\python.exe tools/probe_stream.py
.venv\Scripts\python.exe tools/probe_youtube.py bqcPx0KRsRM --runs 10
```

ყოველი ცდა ახალ პროცესშია. resolveMs ზომავს before_dl მარკერის გამოჩენას დაახლოებით 25 ms ინტერვალით. firstByteMs აღნიშნავს yt-dlp-ის stdout-ის პირველი ბლოკის მიღებას. firstPcmMs და buffer5sMs აღნიშნავს FFmpeg-ის პირველ PCM ბლოკსა და 960 000 ბაიტის დაგროვებას (48 kHz, stereo, signed 16-bit). ყველა დრო ითვლება პროცესის გაშვებიდან. CPU და RSS პერიოდული შეფასებებია. HTTP 403/429 ან მიუწვდომელი ვიდეო წყვეტს სერიას. სკრიპტი აუდიოს დისკზე არ ინახავს. ტესტი დამოუკიდებელია საიტისგან. ტელეფონამდე მიწოდება, Web Audio და დინამიკის დაყოვნება ცალკე გასაზომია.

ორი ტელეფონით ერთი YouTube ვიდეოს მოსასმენად გახსენი საჯარო ოთახი iPhone-ზე Wi-Fi-ით და სტუმრის ბმული Android-ზე მობილური ინტერნეტით. ორივე ტელეფონი ვიდეოს უშუალოდ YouTube-ის ხილულ პლეერში უკრავს. მიკროფონის ნებართვა საჭირო არ არის.

## ლოკალური გაშვება

`package.json`-ის საქაღალდეში, Node.js 20.11 ან უფრო ახალი ვერსიით, შეასრულე ეს სამი ბრძანება.

```sh
npm ci
npm run build
npm start
```

გახსენი [ლოკალური საიტი](http://localhost:3000). ნაგულისხმევი პორტია `3000`. ორი სხვადასხვა ქსელიდან გამოცდისთვის გამოიყენე ქვემოთ აღწერილი საჯარო განთავსება.

## საჯარო HTTPS ოთახი Render-ზე

1. პროექტის ფაილები განათავსე GitHub-ის რეპოზიტორიაში. პროექტის ძირეულ საქაღალდეში უნდა იყოს `package.json`, `package-lock.json`, `server/`, `src/`, `public/` და `index.html`.
2. [Render Dashboard](https://dashboard.render.com)-ში აირჩიე **New → Web Service**, მიაბი რეპოზიტორია და აირჩიე მისი branch.
3. **Language** აირჩიე **Node**. **Root Directory** დატოვე ცარიელი, თუ `package.json` რეპოზიტორიის ზედა დონეზეა. თუ მთელი პროექტი ქვესაქაღალდეში შეიტანე, მიუთითე ამ საქაღალდის გზა რეპოზიტორიის ძირიდან.
4. **Build Command** ჩაწერე `npm ci --include=dev && npm run build`, **Start Command** — `npm start`, **Health Check Path** — `/healthz`. დატოვე **ერთი ინსტანსი**. სერვერი Render-ის `PORT`-ს ავტომატურად იყენებს.
5. აირჩიე **Deploy Web Service**. სტატუსის **Live** მიღების შემდეგ გახსენი Render-ის მიერ ნაჩვენები `https://…onrender.com` მისამართი. `/healthz` აბრუნებს `{"ok":true}`. ბრაუზერი ოთახის კავშირს იმავე დომენის `/ws`-ზე WSS-ით ხსნის.

ოთახები ამ ერთი სერვერის მეხსიერებაშია. სერვერის გადატვირთვის, ხელახალი განთავსების ან დაძინების შემდეგ შექმენი ახალი ოთახი. მასპინძლის მართვის უფლება იმავე ჩანართში ინახება. სტუმრებისთვის გამოიყენე ამ ოთახის გაზიარების ბმული ან QR. [Render-ის Node.js ინსტრუქცია](https://render.com/docs/deploy-node-express-app) · [WebSocket Render-ზე](https://render.com/docs/websocket)

## Vercel-ზე განთავსება Render-ის ოთახის სერვერით

1. ჯერ გაუშვი ზემოთ აღწერილი ერთი Render Web Service. დააკოპირე მისი რეალური საჯარო მისამართი, მაგალითად `https://name.onrender.com`.
2. Vercel Dashboard-ში აირჩიე **Add New → Project**, მიაბი იგივე Git რეპოზიტორია და **Root Directory** მიუთითე საქაღალდეზე, სადაც `package.json` და `vercel.json` დევს. **Framework Preset** ველში აირჩიე **Vite**, **Install Command** ველში ჩაწერე `npm ci --include=dev`, **Build Command** ველში — `npm run build`, ხოლო **Output Directory** ველში — `dist`.
3. პირველი **Deploy**-ის წინ, **Environment Variables**-ში Production-ისთვის დაამატე `VITE_ROOM_SERVER_ORIGIN` და მნიშვნელობად ჩაწერე Render-ის სრული HTTPS მისამართი, გზისა და ბოლო `/`-ის გარეშე. Vite ამ მნიშვნელობას აწყობისას კითხულობს. თუ ცვლადი მოგვიანებით შეცვალე, Vercel-ის **Deployments**-იდან ხელახლა გაუშვი Production-ის **Redeploy**. [Vite-ის გარემოს ცვლადები](https://vite.dev/guide/env-and-mode)
4. Vercel-ის **Settings → Domains**-იდან აიღე პროექტის სტაბილური Production დომენი. Render-ის შესაბამის სერვისში გახსენი **Environment**, დაამატე `PUBLIC_ORIGIN` ზუსტად ამ მნიშვნელობით, მაგალითად `https://name.vercel.app`, და აირჩიე **Save and deploy**. ეს მისამართი განსაზღვრავს რომელი საიტიდან მიიღებს სერვერი ოთახის შექმნისა და WebSocket კავშირის მოთხოვნებს. [Render-ის გარემოს ცვლადები](https://render.com/docs/configure-environment-variables)
5. ორივე ტელეფონზე გამოიყენე Vercel-ის Production მისამართი. შექმენი ოთახი და გახსენი მისივე QR. `vercel.json`-ის წესი სტუმრის პირდაპირ `/r/…` ბმულს React აპში ხსნის. არჩეულ ოთახში მონაცემები Render-ის `/ws`-ზე WSS-ით გადის. [Vite Vercel-ზე](https://vercel.com/docs/frameworks/frontend/vite)

Vercel Functions-ში WebSocket მხარდაჭერა 2026 წლის 20 ოქტომბრიდან ზოგადად ხელმისაწვდომია. მთლიანად Functions-ზე გადასვლისას ახალი კავშირები შეიძლება სხვადასხვა ინსტანსს შეხვდეს, ღია კავშირებს კი ფუნქციის დროის ლიმიტი აქვს. ამისთვის სერვერს დასჭირდება ოთახის საერთო საცავი და შეტყობინებების განაწილება (მაგალითად Redis და Pub/Sub), პროცესებს შორის შედარებადი სესიის საათი და ვადის გასვლის შემდეგ კავშირის აღდგენა. [Vercel-ის გამოშვება](https://vercel.com/changelog/websocket-support-is-now-generally-available) · [კავშირები და მდგომარეობა ინსტანსებს შორის](https://vercel.com/kb/guide/do-vercel-serverless-functions-support-websocket-connections)

## ორი ტელეფონით მოსმენა

1. iPhone-ზე Safari-თი გახსენი განთავსებული საიტი და დააჭირე **ოთახის შექმნა**. ჩასვი YouTube ვიდეოს ბმული და დააჭირე **არჩევა**. პირველ ცდად გამოდგება Jim Dooley-ის 90 BPM დრამი, ხანგრძლივობით 20:37. შემოწმებისას YouTube ამ ვიდეოს ოფიციალურ embed-ს აბრუნებდა. [სატესტო ვიდეო](https://www.youtube.com/watch?v=bqcPx0KRsRM)
2. Android-ზე გამორთე Wi-Fi და გახსენი ოთახის QR ან ბმული Chrome-ში. ტელეფონები დადე გვერდიგვერდ, მსგავსი ხმის დონით. გამოიყენე ჩაშენებული დინამიკები და ორივე ეკრანი დატოვე ხილული.
3. **პირველი დარტყმა.** სტუმარი აჭერს **ხმის ჩართვა ამ ტელეფონზე**, შემდეგ მასპინძელი — **ყველასთვის დაკვრა**. ჩაინიშნე, პირველი დარტყმა ერთჯერადად გაისმა თუ გაორდა, ორივე მოწყობილობა ნამდვილად უკრავდა თუ არა და დასჭირდა თუ არა სტუმარს მეორე შეხება. თუ ბრაუზერი ამას ითხოვს, დააჭირე ▶ უშუალოდ ხილულ ვიდეოში. ახალი სტარტის გამოსაცდელად ტრეკი თავიდან აირჩიე ან შექმენი ახალი ოთახი.
4. **შუაში შეერთება.** სტუმარმა დახუროს ოთახის გვერდი და კვლავ გახსნას ბმული, სანამ iPhone-ზე ტრეკი უკრავს. წამზომით გაზომე დრო სტუმრის ხმის ჩართვის ღილაკიდან იმ მომენტამდე, როცა ორივე დინამიკზე რიტმი ერთიანად ისმის. ცალკე ჩაინიშნე რეკლამა, პლეერზე დამატებითი შეხება ან ხელით სინქრონიზაცია. როცა ერთიანი რიტმი არ დგება, ასე ჩაწერე შედეგშიც.
5. **ათი წუთი.** ცალკე გაშვებაზე მოუსმინე ათი წუთი ხელით ჩარევის გარეშე. ჩაინიშნე პირველი გასაგონი ორმაგი დარტყმის, ხმის წყვეტის ან შესამჩნევი რიტმული აცდენის დრო. ავტომატური კორექცია გამორთულია. საბაზისო ცდის დასრულების შემდეგ, მხოლოდ იმ ტელეფონზე, რომლის გასწორებაც გინდა, დააჭირე **ხელახლა სინქრონიზაცია** და კვლავ შეაფასე ხმა. მეორე ტელეფონი დაკვრას აგრძელებს.

დიაგნოსტიკაში **კავშირის RTT** არის სერვერთან მიმოსვლის დრო. **პლეერის შეფასებული აცდენა** არის YouTube-ის პოზიცია მინუს იმავე მომენტისთვის გამოთვლილი სამიზნე პოზიცია. დადებითი მნიშვნელობა პლეერის წინ ყოფნას ნიშნავს. დინამიკებიდან დარტყმის დამთხვევა შეაფასე მოსმენით. ერთი მოწყობილობის რეკლამა, ჩატვირთვა ან დაბრუნება ოთახის პაუზას არ იწვევს.
# Optional Beatroom audio catalog

Set `AUDIO_CATALOG_DIR` on the Node room server to an absolute directory on persistent storage. Add audio files and a `manifest.json` array. The server reads the manifest at startup. Restart it after changing the catalog. Uploading a file to a room still makes it available only in that room and does not add it to the catalog.

```json
[
  {
    "id": "sample-song",
    "file": "Sample.wav",
    "title": "Sample Song",
    "rights": "Playback permission held by the catalog operator",
    "youtubeId": "abcdefghijk"
  }
]
```

The `youtubeId` field is optional. It links the supplied recording to a YouTube URL for host confirmation. The audio is served from `Sample.wav`, never fetched from YouTube. Catalog files must be MP3, WAV, or M4A and at most 32 MiB each. Keep the catalog directory mounted on persistent storage in production. Configure `YOUTUBE_API_KEY` on the room server to enable YouTube text search. YouTube URLs still work without that key.


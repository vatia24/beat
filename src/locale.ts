import { useSyncExternalStore } from 'react'

type Language = 'ka' | 'en'
const storage = 'beatroom.language'
const listeners = new Set<() => void>()
export let language: Language = 'ka'
function apply(l: Language) {
  language = l
  document.documentElement.lang = l
  document.title = l === 'ka' ? 'Beatroom — საერთო მოსმენა' : 'Beatroom — Listen together'
}
try {
  apply(localStorage.getItem(storage) === 'en' ? 'en' : 'ka')
} catch {
  apply('ka')
}
export function switchLanguage(l: Language) {
  apply(l)
  try {
    localStorage.setItem(storage, l)
  } catch {
    /* Private mode */
  }
  listeners.forEach((update) => update())
}
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export const useLanguage = () => useSyncExternalStore(subscribe, () => language)

const english: Record<string, string> = {
  ჩვენება: 'Preview',
  'ბოლო 60 წამი · ±': 'Last 60 seconds · ±',
  'პლეერის შეფასებული აცდენა': 'Estimated player drift',
  'გაზომვის შეჩერება': 'Stop measuring',
  'ახალი გაზომვა': 'New measurement',
  'გაზომვის დაწყება': 'Start measuring',
  'საათების სხვაობა': 'Clock offset',
  'ბოლო გაზომვის ასაკი': 'Last sample age',
  'აუდიო ბუფერში': 'Buffered audio',
  ' წმ': ' s',
  სიჩქარე: 'Speed',
  'სინქრონიზაციის ცდები': 'Sync attempts',
  'ატვირთვიდან დაკვრამდე': 'Upload to playback',
  'არჩევიდან დაკვრამდე': 'Selection to playback',
  'Play-დან დაკვრამდე': 'Play to playback',
  'JSON ექსპორტი (': 'Export JSON (',
  'ახალი გაზომვა წინას წაშლის. სტარტის დრო მასპინძელზე ფასდება. YouTube-ზე ვიყენებთ პირველ PLAYING მოვლენას.':
    'A new measurement replaces the previous one. Start time is measured on the host using the first YouTube PLAYING event.',
  'ფაილი იტვირთება…': 'Downloading file…',
  'აუდიო დაკვრისთვის მზადდება…': 'Preparing audio…',
  'ფაილი მზადაა. ჩართე ხმა ამ ტელეფონზე.': 'File ready. Enable sound on this device.',
  'ხმა შეჩერებულია. გასაგრძელებლად ჩართე ხმა ამ ტელეფონზე.': 'Sound paused. Enable sound to continue.',
  'სესიის საათს ველოდებით…': 'Waiting for the room clock…',
  'ტელეფონი მზადაა საერთო სტარტისთვის.': 'Ready to start together.',
  'დაკვრა დაპაუზებულია.': 'Playback paused.',
  'საერთო სტარტი დაგეგმილია.': 'Start scheduled.',
  'უკრავს ამ ტელეფონზე. ავტომატური სინქრონიზაცია ჩართულია.': 'Playing on this device. Auto-sync is on.',
  'ფაილის დაკვრა დასრულდა.': 'Playback finished.',
  'ფაილი ვერ მომზადდა.': 'Could not prepare the file.',
  'ხმის ჩართვა ვერ მოხერხდა. დაბრუნდი გვერდზე და კვლავ შეეხე ღილაკს.':
    'Return to this page and tap again to enable sound.',
  'ამ ბრაუზერში აუდიოს ჩართვა ვერ მოხერხდა.': 'This browser could not start audio.',
  'ეს ტელეფონი ფაილს ვერ კითხულობს. სცადე სხვა MP3 ან WAV ფაილი.':
    'This device cannot read the file. Try another MP3 or WAV.',
  'ჩამოტვირთვა ვერ დასრულდა. შეამოწმე კავშირი და ხელახლა სცადე.':
    'Download failed. Check your connection and retry.',
  'აუდიოფაილის პლეერი': 'Audio player',
  'მოწყობილობებს შორის მცირე აცდენას პლეერი ავტომატურად ასწორებს.':
    'Output timing varies across devices. Small offsets are corrected automatically.',
  'ხმის ჩართვა ამ ტელეფონზე': 'Enable sound on this device',
  'ხელახლა სინქრონიზაცია': 'Resync this device',
  'ხელახლა ჩატვირთვა': 'Reload',
  'ამ დინამიკის დროებითი გასწორება': 'Adjust this speaker for now',
  '„დაგვიანებულად ჟღერს“ — ხმას ადრე გაიტანს. „ადრე ჟღერს“ — უკან გადაიწევს.':
    'Choose “Late” to play earlier or “Early” to play later.',
  'დინამიკი დაგვიანებულად ჟღერს': 'Sounds late',
  'დინამიკი ადრე ჟღერს': 'Sounds early',
  განულება: 'Reset',
  'ატვირთვა მასპინძლის ჩანართიდან სცადე.': 'Upload from the host tab.',
  'ატვირთვის უფლება ვერ დადასტურდა. გადაამოწმე ოთახი და საიტის მისამართი.':
    'Upload not authorized. Check the room and site address.',
  'ოთახი ვეღარ მოიძებნა. შექმენი ახალი ოთახი.': 'Room expired. Create a new one.',
  'ატვირთვისას ოთახის მდგომარეობა შეიცვალა. ფაილი ისევ შეგიძლია ატვირთო.':
    'The room changed during upload. Try again.',
  'ფაილი დიდია. აირჩიე მაქსიმუმ 32 MiB ზომის ფაილი.': 'Choose a file up to 32 MiB.',
  'ეს ფორმატი ვერ ამოვიცანით. აირჩიე MP3, WAV ან M4A.': 'Unsupported format. Choose MP3, WAV or M4A.',
  'სერვერის დროებითი საცავი დაკავებულია. მოგვიანებით სცადე ან აირჩიე პატარა ფაილი.':
    'Temporary storage is full. Try a smaller file or retry later.',
  'ფაილი ცარიელია.': 'File is empty.',
  'ატვირთვა ვერ დასრულდა. ხელახლა სცადე.': 'Upload failed. Try again.',
  'სერვერთან კავშირი ვერ დამყარდა. შეამოწმე ინტერნეტი და ოთახის სერვერის მისამართი.':
    'Cannot reach the room server. Check your connection.',
  'ატვირთვა ვერ დასრულდა.': 'Upload failed.',
  აუდიოფაილი: 'Audio file',
  'MP3, WAV ან M4A · მაქსიმუმ 32 MiB. ფაილი დროებით ინახება ოთახში.':
    'MP3, WAV or M4A · Up to 32 MiB. Stored temporarily in this room.',
  'იტვირთება…': 'Uploading…',
  ატვირთვა: 'Upload',
  'გამომავალი დრო': 'Output timestamp',
  'დაყოვნების შეფასება': 'Estimated latency',
  უცნობი: 'Unknown',
  იტვირთება: 'Loading',
  იშიფრება: 'Decoding',
  'ხმა ჩართე': 'Enable sound',
  გაჩერებული: 'Stopped',
  'ფონური რეჟიმი': 'Background',
  საათი: 'Clock',
  მზადაა: 'Ready',
  პაუზა: 'Paused',
  სტარტი: 'Starting',
  უკრავს: 'Playing',
  დასრულდა: 'Ended',
  შეცდომა: 'Error',
  'ფაილის მომზადება': 'Preparing file',
  'ხმის ჩართვა': 'Enable sound',
  'საათის სინქრონიზაცია': 'Syncing clocks',
  'მონაწილეთა სინქრონიზაცია': 'Device sync',
  'თითოეული მოწყობილობა აცდენას თავის საათზე ზომავს. აქ მონაწილეების მონაცემების შედარება შეგიძლია.':
    'These readings are for reference. Each device measures its own timing.',
  მონაწილე: 'Device',
  მდგომარეობა: 'State',
  პოზიცია: 'Position',
  'შეფასებული აცდენა': 'Estimated drift',
  'დარჩენილი აცდენა': 'Residual drift',
  გამომავალი: 'Output',
  მასპინძელი: 'Host',
  სტუმარი: 'Guest',
  მოძველებული: 'Stale',
  'კავშირს ელოდება': 'Connecting',
  ახალი: 'Fresh',
  'შეფასებული სხვაობის 95-ე პროცენტილი:': '95th percentile of estimated offset',
  '· შესაფერისი': '· valid',
  შემოწმებიდან: 'samples',
  'გაზომვის განულება': 'Reset measurement',
  'ორ მოწყობილობას შორის სხვაობა (': 'Difference between devices (',
  რიგი: 'Queue',
  გამეორება: 'Repeat',
  ტრეკი: 'Track',
  'ფლეილისტი 2 MB-ზე დიდია. დაყავი რამდენიმე სიად.': 'Playlist exceeds 2 MB. Split it into smaller lists.',
  იმპორტი: 'Import',
  ექსპორტი: 'Export',
  'ოთახის მუსიკა': 'Room music',
  'რიგის შენახვა': 'Save queue',
  'რიგში დარჩენილი ადგილები': 'Available queue slots',
  'აირჩიე Beatroom-ის ფლეილისტი (.json, მაქს. 2 MB).': 'Choose a Beatroom playlist (.json, max 2 MB).',
  გასუფთავება: 'Clear',
  'შემდეგი ტრეკი': 'Up next',
  'პირველი ტრეკი': 'First track',
  'შემდეგი ▶': 'Skip ▶',
  'რიგის დაწყება ▶': 'Start queue ▶',
  'აწევა ': 'Move up ',
  'ამოღება ': 'Remove ',
  'შენახვა ვერ მოხერხდა. შეამოწმე ბრაუზერის საცავი.': 'Could not save. Check your browser storage.',
  'ჩემი მუსიკა': 'My music',
  'შენახულია · ': 'Saved to ',
  'აირჩიე განსხვავებული სახელი.': 'Choose a different name.',
  'შეიქმნა · ': 'Created · ',
  ფლეილისტი: 'Playlist',
  'ახალი ფლეილისტი': 'New playlist',
  შექმნა: 'Create',
  'ფლეილისტები ამ ბრაუზერში ინახება. სიმღერები YouTube-ის ძიებიდან დაამატე.':
    'Playlists stay in this browser. Add tracks from YouTube search.',
  'რიგში დამატება (': 'Add to queue (',
  'წავშალო „': 'Delete “',
  წაშლა: 'Delete',
  '▶ დაკვრა': '▶ Play',
  '+ რიგში': '+ Queue',
  'წყარო მიუწვდომელია': 'Source unavailable',
  ამოღება: 'Remove',
  'ოთახი ვერ შეიქმნა. შეამოწმე კავშირი და ხელახლა სცადე.':
    'Could not create a room. Check your connection and retry.',
  'სინქრონული მოსმენა': 'Listen in sync',
  'ბევრი ტელეფონი.': 'Many phones.',
  'ერთი რიტმი.': 'One beat.',
  'გააერთიანე მეგობრების ტელეფონები და მოუსმინეთ მუსიკას ერთად. საკმარისია ბრაუზერი.':
    'Turn your friends’ phones into a shared sound system. All you need is a browser.',
  'იქმნება…': 'Creating…',
  'ოთახის შექმნა': 'Create a room',
  'აირჩიე მუსიკა': 'Pick a track',
  'YouTube, აუდიოფაილი ან პირდაპირი ბმული.': 'Choose YouTube, an audio file or a direct link.',
  'გაუზიარე ოთახის ბმული ან QR კოდი.': 'Share your room link or QR code.',
  'ჩართეთ ხმა': 'Turn up the sound',
  'თითოეულ ტელეფონზე ჩართეთ ხმა და დაიწყეთ ერთად.': 'Enable sound on each phone and start together.',
  'გამოიყენე ოთახის ბმული.': 'Use the room link.',
  'ბმული დაკოპირდა.': 'Link copied.',
  'მონიშნული ბმული დააკოპირე.': 'Copy the selected link.',
  'მოიწვიე მეგობრები': 'Invite friends',
  'ოთახში შესასვლელი QR კოდი': 'Scan to join the room',
  'დაასკანერე QR ან გახსენი ოთახის ბმული მეორე ტელეფონზე.':
    'Scan the code or open the room link on another phone.',
  'ოთახის ბმული': 'Room link',
  კოპირება: 'Copy',
  გაზიარება: 'Share',
  'ჩასვი YouTube ვიდეოს სწორი ბმული.': 'Paste a valid YouTube video link.',
  'ძიებისთვის მაქსიმუმ 80 სიმბოლო გამოიყენე.': 'Keep your search under 81 characters.',
  'ჩაწერე სიმღერის სახელი ან ჩასვი YouTube-ის ბმული.': 'Enter a song name or YouTube link.',
  'YouTube-ზე ჩასაშენებელი ვიდეო ვერ მოიძებნა. სცადე სხვა სიტყვები ან ბმული.':
    'No embeddable videos found. Try a different search or paste a link.',
  'ძიების ლიმიტი ამოიწურა. რამდენიმე წამში ხელახლა სცადე.': 'Search limit reached. Try again shortly.',
  'YouTube-ის ძიება დროებით მიუწვდომელია. შეგიძლია ბმულის ჩასმა.':
    'YouTube search is unavailable. Paste a link instead.',
  'ძიება ვერ შესრულდა.': 'Search failed.',
  'შემდეგი სიმღერა': 'Find another track',
  'მოძებნე სიმღერა': 'Find a track',
  'სიმღერა ან YouTube ბმული': 'Song, artist or YouTube link',
  'იძებნება…': 'Searching…',
  არჩევა: 'Select',
  ძიება: 'Search',
  'აირჩიე ვიდეო ან დაამატე რიგში. შემდეგი ტრეკი ავტომატურად ჩაირთვება.':
    'Select a video or queue it to play next automatically.',
  შენახვა: 'Save to',
  '+ ახალი ფლეილისტი': '+ New playlist',
  არჩეულია: 'Selected',
  'შეცვალე ტრეკი': 'Replace track',
  '+ რიგში (': '+ Queue (',
  '✓ შენახულია': '✓ Saved',
  '+ ფლეილისტში': '+ Playlist',
  'ვიდეო არჩეულია': 'Video selected',
  'ჩართე ხმა': 'Enable sound',
  'ხელახლა დაკავშირება': 'Reconnecting',
  ფონზეა: 'In background',
  შეჩერებულია: 'Interrupted',
  'არ დაწყებულა': 'Not started',
  მოლოდინი: 'Waiting',
  'შეხებაა საჭირო': 'Tap required',
  'ტრეკი არ არის': 'No track',
  'სტარტი დანიშნულია': 'Scheduled',
  'დაკვრა შეჩერებულია': 'Playback paused',
  'აუდიო მზადდება': 'Preparing audio',
  უცნობია: 'Unknown',
  დაკავშირება: 'Connecting',
  'მოსასმენი ოთახი': 'Listening room',
  ' მონაწილე': ' joined',
  'კავშირი მყარდება': 'Connecting…',
  'ტრეკის წყარო': 'Track source',
  ფაილი: 'File',
  ბმული: 'Link',
  სიები: 'Playlists',
  'აუდიოფაილის პირდაპირი HTTPS ბმული': 'Direct HTTPS audio link',
  'MP3, WAV, FLAC, OGG, M4A და სხვა. ბმული პირდაპირ საჯარო აუდიოფაილს უნდა ხსნიდეს.':
    'MP3, WAV, FLAC, OGG, M4A and more. Use a public link to the audio file itself.',
  'სტრიმის დასრულება ყველასთვის': 'End stream for everyone',
  'მასპინძელი არჩევს ტრეკს': 'The host is picking a track',
  'ოთახში ხარ. YouTube-მა შეიძლება ვიდეოზე შეხება მოგთხოვოს.':
    'You’re in. YouTube may ask you to tap the video.',
  '＋ სხვა სიმღერის ძიება': '＋ Find another track',
  'ოთახის გახსნა ვერ მოხერხდა.': 'Could not open the room.',
  'ოთახის მონაცემები იტვირთება…': 'Loading room…',
  'მთავარზე დაბრუნება': 'Back home',
  'ხელახლა ცდა': 'Retry',
  'სტუმრების შეთავაზებები': 'Guest suggestions',
  'რიგის დალაგება ხმებით': 'Order queue by votes',
  'გამორთვისას ხმები წაიშლება და ხელით დალაგებული რიგი დაბრუნდება.': 'Turning voting off clears votes and restores manual order.',
  'შემოთავაზებული სიმღერა მხოლოდ შენი თანხმობით დაემატება რიგს.': 'Suggested songs only enter the queue when you approve them.',
  'დამტკიცება': 'Approve',
  'უარყოფა': 'Decline',
  'რიგის არევა': 'Shuffle queue',
  'ხმა მიეცი სიმღერას. მეტი ხმა მას წინ გადმოიტანს.': 'Vote for a song to move it up the queue.',
  'ხმის მიცემა': 'Vote',
  'ეს სიმღერა უკვე რიგშია ან დამტკიცებას ელოდება.': 'This song is already queued or awaiting approval.',
  'შეთავაზებების სია სავსეა. დაელოდე მასპინძლის პასუხს.': 'Suggestion limit reached. Wait for the host to review songs.',
  'შესთავაზე მასპინძელს მაქსიმუმ 3 სიმღერა. ის გადაწყვეტს, რა დაემატოს რიგს.': 'Suggest up to 3 songs. The host decides what goes in the queue.',
  'ელოდება დამტკიცებას': 'Awaiting approval',
  'რიგშია': 'Queued',
  'შეთავაზება': 'Suggest',
  'წინა სიმღერა': 'Previous track',
  'შემდეგზე გადასვლა': 'Next track',
  'ოთახის აღდგენას ველოდებით…': 'Waiting for the host to restore the room…',
  'ოთახი აღდგა. ხელახლა ატვირთე ფაილი ან ჩასვი აუდიობმული.': 'Room restored. Upload the file or paste the audio link again.',
  'ოთახი აღდგა. დაკვრა პაუზაზეა.': 'Room restored. Playback is paused.',
  'სტუმრების დასაბრუნებლად გახსენი ოთახი.': 'Unlock the room so guests can rejoin.',
  'მასპინძელმა ოთახიდან გაგთიშა.': 'The host disconnected you from this room.',
  'მონაწილე უკვე გავიდა ოთახიდან.': 'This participant already left.',
  'ცოტა ხანში ისევ სცადე.': 'Please try again shortly.',
  'მონაწილეები': 'Participants',
  'სახელი ამ ოთახში': 'Name in this room',
  'არასავალდებულო': 'Optional',
  'დამახსოვრება': 'Save',
  ' (შენ)': ' (you)',
  'თანაწამყვანი': 'Co-host',
  'გავთიშო მონაწილე? ღია ოთახში ბმულით დაბრუნება შესაძლებელია.': 'Disconnect this guest? They can rejoin an open room with the link.',
  'გაუქმება': 'Cancel',
  'გათიშვა': 'Disconnect',
  'უფლების გაუქმება': 'Revoke co-host',
  'თანაწამყვანად დანიშვნა': 'Make co-host',
  'თანაწამყვანი მართავს დაკვრას და არსებულ რიგს. გათიშვისას ეს უფლება უქმდება.': 'Co-hosts control playback and the current queue. Disconnecting ends their permission.',
  'ოთახის მართვა': 'Room controls',
  'საერთო სტარტი დანიშნულია': 'Start scheduled',
  'ოთახში მუსიკა უკრავს': 'Playing in the room',
  'ტრეკი შერჩეულია': 'Track selected',
  'ჯერ აირჩიე ტრეკი': 'Pick a track first',
  ტელეფონი: 'devices',
  'ყველასთვის პაუზა': 'Pause for everyone',
  'საერთო სტარტი': 'Start together',
  'მზად ტელეფონებით დაკვრა': 'Start with ready devices',
  დიაგნოსტიკა: 'Diagnostics',
  'კავშირის RTT': 'Network RTT',
  'სამიზნე პოზიცია': 'Target position',
  'სტრიმის პოზიცია': 'Stream position',
  'ფაილის პოზიცია': 'File position',
  'YouTube-ის პოზიცია': 'YouTube position',
  'პლეერის მდგომარეობა': 'Player state',
  'აცდენა ითვლება პლეერის პოზიციით. დადებითი მნიშვნელობა ნიშნავს, რომ პლეერი სამიზნეს უსწრებს. დინამიკიდან ხმის გამოსვლის დრო ცალკე სიდიდეა.':
    'Positive drift means this player is ahead. This estimate does not measure sound leaving the speaker.',
  'ავტომატური კორექცია ჩართულია': 'Auto-sync enabled',
  'ავტომატური გასწორება შეგიძლია YouTube-ის პლეერის ქვეშ ჩართო ან გამორთო.':
    'Toggle automatic position correction in the YouTube player controls.',
  'შემდეგი ·': 'Up next ·',
  'ვერ ჩაიტვირთა': 'Failed to load',
  'წმ)': 's)',
  აუდიობმული: 'Audio link',
  'Opus · ბუფერშია': 'Opus · Buffered',
  'წმ ·': 's ·',
  'სამიზნე ': 'target ',
  'სტარტისთვის საჭიროა 5 წმ': '5 s needed to start',
  'სტრიმი შეწყდა.': 'Stream interrupted.',
  'მასპინძელმა გადაამოწმოს ბმული ან აირჩიოს სხვა ტრეკი.':
    'Ask the host to check the link or pick another track.',
  'მზადაა საერთო სტარტისთვის': 'Ready to start together',
  'უკრავს ამ ტელეფონზე': 'Playing on this device',
  'კავშირი შეფერხდა. ხელახლა ვცდილობთ…': 'Connection interrupted. Retrying…',
  'ტრეკი აღარ არის ხელმისაწვდომი. განაახლე ძიება.': 'Track unavailable. Search again.',
  'რიგი შეიცვალა. კვლავ აირჩიე შემდეგი ტრეკი.': 'The queue changed. Select the next track again.',
  'რიგში მაქსიმუმ 60 ტრეკს დაამატებ.': 'The queue holds up to 60 tracks.',
  'ჩასვი აუდიოფაილის პირდაპირი საჯარო HTTPS ბმული.': 'Paste a public HTTPS link to an audio file.',
  'ბმულის შეცვლამდე დაელოდე 3 წამს და ისევ სცადე.': 'Wait three seconds before changing links.',
  'ორივე სტრიმი დაკავებულია. ძველ ოთახში დაასრულე სტრიმი ან მოგვიანებით სცადე.':
    'Both streaming slots are busy. End another stream or try later.',
  'ოთახი ვერ მოიძებნა. სთხოვე მასპინძელს ახალი ბმული.': 'Room not found. Ask the host for a new link.',
  'ამ ოთახის მართვა მხოლოდ მასპინძელს შეუძლია.': 'Only the host can control this room.',
  'ოთახის მდგომარეობა შეიცვალა. გადაამოწმე და ხელახლა სცადე.':
    'The room changed. Check the player and retry.',
  'ვიდეოს ბმული ვერ ამოვიცანით.': 'Unrecognized video link.',
  'ჯერ აირჩიე ტრეკი.': 'Select a track first.',
  'ჯერ ყველა საჭირო ტელეფონი არ არის მზად. შეამოწმე პანელი და ხელახლა სცადე.':
    'Some devices are not ready yet. Check the panel and retry.',
  'ოთახმა მოთხოვნა ვერ შეასრულა. გადაამოწმე მდგომარეობა და ხელახლა სცადე.':
    'Request failed. Check the room and retry.',
  'ოთახის სერვერთან კავშირი ვერ შეიქმნა. გადაამოწმე სერვერის მისამართი.':
    'Cannot connect to the room server. Check its address.',
  'სერვერთან კავშირი გაწყდა. ვცდილობთ აღდგენას.': 'Connection lost. Reconnecting…',
  'სერვერის დასტური არ მიგვიღია. ოთახის მდგომარეობას თავიდან ვიღებთ.':
    'No confirmation received. Refreshing room state.',
  'პლეერის პოზიცია სტაბილურად ვერ გაიზომა. როცა სიმღერა შეუფერხებლად გაისმება, ისევ სცადე.':
    'Unstable readings. Retry when playback is smooth.',
  'სხვა პლეერებთან შეფასებული აცდენა ': 'Estimated drift from peers ',
  ' პოზიციები ახლოსაა. თუ ექო გესმის, გამოიყენე ხმის მორგება.':
    ' The players are close. Adjust speaker timing if you hear an echo.',
  ' ხელით გასწორების შემდეგ მცირე აცდენა დარჩა.': ' Manual sync finished with some drift remaining.',
  'ოთახის სამიზნე ვიდეოს ბოლოს გასცდა. მასპინძელს შეუძლია სიმღერის თავიდან დაწყება.':
    'Target is past the end. The host can restart the track.',
  'ვიდეოს ბმული არასწორია. მასპინძელმა სხვა ბმული უნდა აირჩიოს.':
    'Invalid video link. Ask the host for another one.',
  'ამ ბრაუზერში ვიდეო ვერ ჩაირთო. სცადე პლეერის ხელახლა გახსნა.':
    'Playback failed in this browser. Reload the player.',
  'ვიდეო წაშლილია ან დახურულია. მასპინძელმა სხვა ბმული უნდა აირჩიოს.':
    'This video is private or unavailable. Ask the host for another link.',
  'YouTube ამ ვიდეოს აქ ვერ უკრავს. მასპინძელმა ძიებაში სხვა ვერსია აირჩიოს.':
    'YouTube does not allow playback here. Choose another version.',
  'YouTube ამ საიტს ვერ ცნობს. გადაამოწმე, რომ გვერდი საჯარო HTTPS ბმულითაა გახსნილი და Referer იგზავნება.':
    'YouTube cannot identify this site. Use HTTPS and allow the Referer header.',
  'YouTube პლეერი იტვირთება.': 'Loading YouTube…',
  'ეს პლეერი მცირე პაუზის შემდეგ ჯგუფს შეუერთდება.': 'Rejoining after a short pause.',
  'ადგილობრივი კორექცია შეწყდა. დასაბრუნებლად გამოაჩინე ვიდეო და ხელახლა სცადე.':
    'Local sync stopped. Bring the video into view and retry.',
  'სინქრონიზაციისთვის ჩართე ძირითადი სიმღერა ჩვეულებრივ სიჩქარეზე (1×) და ხელახლა სცადე.':
    'Play the main track at normal speed (1×) and retry.',
  'სხვა პლეერის ახალი მონაცემები ვერ მივიღეთ. დარწმუნდი, რომ მეორე მოწყობილობაზეც უკრავს.':
    'No recent readings from peers. Check that another device is playing.',
  'ველოდებით საერთო სტარტს.': 'Waiting for everyone to start.',
  'მზადაა. დაკვრა მასპინძლის საერთო ღილაკით დაიწყება.': 'Ready. The host starts playback.',
  'ამ ტელეფონით მონაწილეობის მისაღებად ჩართე ხმა ქვემოთ.': 'Enable sound below to join.',
  'დასაწყებად ეკრანზე გამოაჩინე YouTube პლეერი.': 'Keep the YouTube player visible to start.',
  'ტელეფონი ოთახის საათს ამოწმებს.': 'Checking the room clock…',
  'უერთდები მიმდინარე სიმღერას…': 'Joining the current track…',
  'ვიდეო უხმოდ ემზადება. სიმღერა დასაწყისიდან ჩაირთვება.':
    'Preparing silently. Playback will start from the beginning.',
  'პლეერი მზადაა საერთო სტარტისთვის.': 'Ready to start together.',
  'საერთო სტარტი დანიშნულია.': 'Start scheduled.',
  'დაკვრა მოთხოვნილია. თუ ხმა არ ისმის, ვიდეოში დააჭირე ▶.': 'If you hear nothing, tap ▶ in the video.',
  'ოთახის YouTube ვიდეო': 'Room video',
  'პლეერი ჯერ არ პასუხობს. შეამოწმე ინტერნეტკავშირი და კვლავ სცადე.':
    'Player not responding. Check your connection and retry.',
  'მზადაა. ველოდებით საერთო სტარტს.': 'Ready. Waiting to start together.',
  'ეს ტელეფონი ვიდეოს ტვირთავს.': 'Buffering on this device…',
  'ვიდეო დასრულდა.': 'Video ended.',
  'პლეერი შეჩერდა. როცა სიმღერა გაისმება, ხელახლა სცადე.': 'Player paused. Retry when you hear the music.',
  'დაკვრა დაიწყო. პოზიცია ჯგუფთან ავტომატურად მოწმდება.': 'Playing. Checking sync automatically.',
  'დაკვრა დაიწყო. ჯგუფთან აცდენა პლეერების პოზიციებით იზომება.':
    'Playing. Sync estimates use player positions.',
  'ამ ტელეფონზე დაკვრა შეჩერდა. დაბრუნებისთვის გამოიყენე ხელახლა სინქრონიზაცია.':
    'Playback stopped here. Tap Resync to rejoin.',
  'ვიდეოს ჩართვის შემდეგ პოზიცია ავტომატურად შემოწმდება.': 'Timing will be checked when playback starts.',
  'YouTube ვიდეოს ვერ უკრავს. გადაამოწმე პლეერში ნაჩვენები შეტყობინება.':
    'Check the error shown in the YouTube player.',
  'YouTube პლეერის ჩატვირთვა ვერ მოხერხდა. შეამოწმე კავშირი და კვლავ სცადე.':
    'Could not load YouTube. Check your connection and retry.',
  'ვიდეო ჯერ არ დაწყებულა. თავად პლეერში დააჭირე ▶.': 'Tap ▶ directly in the video to start.',
  ' · ბოლო დაკვრა ': ' · Last played ',
  ' s · ჩატვირთული ': ' s · Loaded ',
  'ჯგუფთან გასასწორებლად პლეერს გადახვევა მოვთხოვეთ. YouTube-ის სინქრონიზაცია მიახლოებითია.':
    'Adjusting player position. YouTube timing is approximate.',
  'გვერდზე დაბრუნების შემდეგ ოთახს ხელახლა შეუერთდი სინქრონიზაციის ღილაკით.':
    'Tap Resync after returning to this page.',
  'დაელოდე ოთახის საათს და საერთო სტარტს.': 'Wait for the room clock and shared start.',
  'თავად ვიდეოში დააჭირე ▶. როცა რეკლამა დასრულდება და სიმღერას გაიგონებ, ხელახლა დააჭირე სინქრონიზაციას.':
    'Tap ▶ in the video. After the ad, tap Resync when the song starts.',
  'როცა ძირითადი სიმღერა გაისმება, ხელახლა დააჭირე სინქრონიზაციას. საჭიროებისას ვიდეოში დააჭირე ▶.':
    'Tap Resync when the main track starts. Tap ▶ in the video if needed.',
  'ამ ტელეფონის პლეერის პოზიცია მოწმდება…': 'Checking this device…',
  'ვიდეო არ ჩაირთო. დააჭირე ▶ პირდაპირ YouTube-ის პლეერში.': 'Tap ▶ directly in the YouTube player.',
  'პოზიციის ავტომატური გასწორება · 1×': 'Auto-sync · 1×',
  'ვიდეო უხმოა · ჩართე ხმა': 'Muted · Enable sound',
  'პოზიცია მოწმდება…': 'Checking…',
  'პლეერის თავიდან ჩატვირთვა': 'Reload player',
  'აცდენას ვაკვირდებით. თუ შენარჩუნდა, პლეერი ავტომატურად ისევ სცდის გასწორებას.':
    'Monitoring drift. We’ll retry automatically if it persists.',
  'სხვა პლეერებთან შეფასებული აცდენა': 'Estimated drift from peers',
  'ms · ხმის მორგების გათვალისწინებით': 'ms · includes timing adjustment',
  'გამოსვლის კომპენსაცია ·': 'Output compensation ·',
  გამორთულია: 'Off',
  'მონაცემები არ არის': 'No data',
  'გამოსვლის დაყოვნების კომპენსაცია · საცდელი': 'Compensate for output latency · Experimental',
  'სტაბილური შეფასება ჯერ არ გვაქვს. მოქმედებს პლეერის სინქრონიზაცია.':
    'Waiting for stable output readings. Player sync is active.',
  'წყვილის შეფასებული სხვაობა': 'Estimated pair difference',
  ' · შეფასებული კომპენსაცია ': ' · estimated compensation ',
  'დიდი დაყოვნებაა. ავტომატური კომპენსაციის ზღვარია ±500 ms. ეს შეფასება დინამიკიდან გამოსულ ხმას არ ზომავს.': 'High latency. Automatic correction is limited to ±500 ms. This estimate does not measure acoustic output.',
  'Web Audio-ს შეფასება ამ მოწყობილობაზე ': 'Web Audio estimate on this device ',
  ' · სხვებთან სხვაობა ': ' · Difference from peers ',
  ' · სხვა შეფასებას ველოდებით.': ' · Waiting for another reading.',
  'Web Audio-ს და YouTube-ის დაყოვნება შეიძლება განსხვავდებოდეს. თუ ექო გაძლიერდა, გამორთე და შეადარე.':
    'Web Audio and YouTube may have different latencies. Turn this off if echo increases.',
  'ხმის მორგება ამ მოწყობილობაზე ·': 'Speaker timing ·',
  'თუ ხმა აქ აგვიანებს, დააჭირე +. თუ ასწრებს, დააჭირე −. პარამეტრი ამ ბრაუზერში ინახება.':
    'If this speaker sounds late, tap +. If early, tap −. Saved in this browser.',
  'ერთეულია ms. ნული აუქმებს მორგებას. მონაცემები პლეერის პოზიციას ასახავს, დინამიკის ხმა არ იზომება.':
    'Values are in ms. Zero resets the adjustment. Readings reflect player position, not speaker output.',
  'სინქრონიზაციის დეტალები': 'Sync details',
  'პლეერების პოზიციების სხვაობა მორგებამდე': 'Player difference before adjustments',
  'პირველი შეფასება საწყის წამში': 'First estimate in the first second',
  'პლეერის შეფასებული აცდენა · p95': 'Estimated player offset · p95',
  'თითო მონაკვეთში ბოლო 600 გაზომვამდე. გაზომვებს შორის მაქსიმალური შუალედი': 'Up to 600 recent samples per phase. Longest gap between measurements',
  '· მიზანი ±10 ms': '· target ±10 ms',
  'სტარტის წინსწრება': 'Start lead',
  'ms · გამოსვლის შესწორება': 'ms · output adjustment',
  'ms · ზედიზედ 3 შეფასება ±15 ms-ში': 'ms · 3 consecutive samples within ±15 ms',
  'ჯერ არ დაფიქსირებულა': 'Not yet',
  ' წამში': ' s',
  'სამიზნე ±5 ms · მცირე აცდენის კორექციები': 'Target ±5 ms · Fine adjustments',
  'პაუზით გასწორება': 'Pause corrections',
  '· გაშვების წინსწრება': '· Resume lead',
  'შემდეგი სტარტის საბაზისო წინსწრება': 'Next start lead',
  'ms · გადახვევის კომპენსაცია': 'ms · seek compensation',
  'ms · სინქრონიზაცია 1× სიჩქარეზე': 'ms · syncing at 1×',
  'ველოდებით მეორე პლეერის მონაცემებს.': 'Waiting for another player.',
  'ეს პლეერი ჯგუფის დროის საყრდენია.': 'This player sets the group timing.',
  'ავტომატური სინქრონიზაცია ჩართულია.': 'Auto-sync is on.',
  'აქტიური პლეერები': 'Active players',
  '· ჯგუფის მედიანა ოთახის საათთან': '· Median vs room clock',
  'ms · ავტომატური გადახვევები': 'ms · automatic seeks',
  'YouTube-ის სინქრონიზაცია მიახლოებითია.': 'YouTube sync is approximate.',
  'YouTube პლეერი': 'YouTube player',
  'ზედიზედ ბევრი ოთახი შეიქმნა. რამდენიმე წამში ისევ სცადე.': 'Too many rooms created. Try again in a few seconds.',
  'სერვერი დატვირთულია. მოგვიანებით სცადე.': 'The server is busy. Try again later.',
  'ოთახი სავსეა. სცადე ხელახლა, როცა ადგილი გათავისუფლდება.': 'Room full. Try again when a spot opens up.',
  'ოთახი ჩაკეტილია. სთხოვე მასპინძელს გახსნა და ხელახლა სცადე.': 'Room locked. Ask the host to unlock it and try again.',
  'ოთახი ჩაკეტილია': 'Room locked',
  'ახალი სტუმრები ვერ შემოვლენ. კავშირის გაწყვეტისას ღია გვერდიდან დაბრუნება 2 წუთის განმავლობაში შეიძლება, თუ ადგილი დარჩა.': 'New guests cannot join. If disconnected, keep this page open to rejoin within 2 minutes, subject to space.',
  'ოთახის გახსნა': 'Unlock room',
  'ახალი სტუმრების შეზღუდვა': 'Lock room to new guests',
  'უფლებები და პაკეტი': 'Permissions and plan',
  'მასპინძელი ირჩევს მუსიკას, მართავს დაკვრას, რიგს და სტუმრების დაშვებას.': 'The host chooses music and controls playback, the queue and guest access.',
  'სტუმარი ამ ტელეფონზე რთავს ხმას და ირგებს სინქრონიზაციას. შესვლა უფასოა.': 'Guests enable sound and adjust sync on their own device. Joining is free.',
  'ოთახის ტევადობა მასპინძლის ჩათვლით': 'Capacity including host',
  'ტრეკები რიგში': 'Tracks in queue',
  'შემცირება': 'Minimize',
  'გაშლა': 'Expand',
  'ოთახის პლეერი': 'Room player',
  'ვიდეოს დასამატებლად ჩასვი YouTube ბმული.': 'Paste a YouTube link to add a video.',
  'მასპინძელი ჯერ ვიდეოს არჩევს.': 'The host is choosing a video.',
  'დაკვრისთვის მზადაა': 'Ready to play',
}
const georgian = Object.fromEntries(Object.entries(english).map(([k, v]) => [v, k]))
export function tr(message: string) {
  const dict = language === 'ka' ? georgian : english
  return Object.hasOwn(dict, message) ? dict[message] : message
}
// Notices can outlive a language change. Translate their static parts only.
export function noticeText(value: string) {
  if (!value) return value
  const dict = language === 'ka' ? georgian : english
  if (Object.hasOwn(dict, value)) return dict[value]
  const prefix = Object.keys(dict).find((k) => k.length > 6 && value.startsWith(k))
  if (!prefix) return value
  const rest = value.slice(prefix.length)
  const suffix = Object.keys(dict).find((k) => k.length > 15 && rest.endsWith(k))
  return dict[prefix] + (suffix ? rest.slice(0, -suffix.length) + dict[suffix] : rest)
}

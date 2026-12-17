import type { Song } from './protocol'

export function videoSong(id:string, artist:string, title:string):Song {
  return { id:'yt:'+id, artist, title, source:'YouTube', link:'https://www.youtube.com/watch?v='+id }
}

export const hits = [
  ['hLQl3WQQoQ0','Adele','Someone Like You'],
  ['5NV6Rdv1a3I','Daft Punk feat. Pharrell Williams','Get Lucky'],
  ['4NRXx6U8ABQ','The Weeknd','Blinding Lights'],
  ['OPf0YbXqDm0','Mark Ronson feat. Bruno Mars','Uptown Funk'],
  ['JGwWNGJdvx8','Ed Sheeran','Shape of You'],
  ['kJQP7kiw5Fk','Luis Fonsi feat. Daddy Yankee','Despacito'],
  ['YQHsXMglC9A','Adele','Hello'],
  ['fJ9rUzIMcZQ','Queen','Bohemian Rhapsody'],
  ['Zi_XLOBDo_Y','Michael Jackson','Billie Jean'],
  ['kXYiU_JCYtU','Linkin Park','Numb'],
  ['hT_nvWreIhg','OneRepublic','Counting Stars'],
  ['IcrbM1l_BoI','Avicii','Wake Me Up'],
  ['60ItHLz5WEA','Alan Walker','Faded'],
  ['oRArmtMA9AI','Marshmello','FLY'],
  ['gCYcHz2k5x0','Martin Garrix','Animals'],
  ['ebXbLfLACGM','Calvin Harris','Summer'],
  ['G7KNmW9a75Y','Miley Cyrus','Flowers'],
  ['DyDfgMOUjCI','Billie Eilish','bad guy'],
  ['pRpeEdMmmQ0','Shakira','Waka Waka'],
  ['CevxZvSJLk8','Katy Perry','Roar'],
  ['09R8_2nJtjg','Maroon 5','Sugar'],
  ['YykjpeuMNEk','Coldplay','Hymn For The Weekend'],
  ['eVTXPUF4Oz4','Linkin Park','In The End'],
  ['ktvTqknDobU','Imagine Dragons','Radioactive'],
  ['rYEDA3JcQqw','Adele','Rolling in the Deep'],
  ['lp-EO5I60KA','Ed Sheeran','Thinking Out Loud'],
  ['nfs8NYg7yQM','Charlie Puth','Attention'],
  ['RgKAFK5djSk','Wiz Khalifa feat. Charlie Puth','See You Again'],
  ['ru0K8uYEZWw','Justin Timberlake',"Can't Stop The Feeling"],
  ['RBumgq5yVrA','Passenger','Let Her Go'],
  ['YqeW9_5kURI','Major Lazer & DJ Snake','Lean On'],
  ['PT2_F-1esPk','The Chainsmokers','Closer'],
  ['JRfuAukYTKg','David Guetta feat. Sia','Titanium'],
  ['L_jWHffIx5E','Smash Mouth','All Star'],
  ['djV11Xbc914','a-ha','Take On Me'],
  ['hTWKbfoikeg','Nirvana','Smells Like Teen Spirit'],
].map(([id,artist,title])=>videoSong(id,artist,title))

import type { FormState } from './types';

export interface Preset {
  title: string;
  style: string;
  lyrics: string;
  seconds: number;
}

export const SAMPLE_PRESETS: Preset[] = [
  {
    title: 'Neon on the Kitchen Floor',
    style:
      'dreamy synth-pop, female vocals, 106 bpm, warm analog synths, gated drums, shimmering pads, catchy chorus',
    seconds: 90,
    lyrics: `[Verse 1]
Coffee going cold beneath the streetlight
Your jacket's on the back of my chair
We're dancing in the glow of the fridge door
Like the whole wide world isn't there

[Pre-Chorus]
And the radio is humming
Something we don't know

[Chorus]
Neon on the kitchen floor
You're the one that I was looking for
Spin me 'round until the morning comes
Neon on the kitchen floor
We don't need a reason anymore
Let the city fade to static, love

[Verse 2]
Half a song and half a conversation
Socks are sliding on the tile
You say my name like it's a secret
I could listen to it for a while

[Chorus]
Neon on the kitchen floor
You're the one that I was looking for
Spin me 'round until the morning comes
Neon on the kitchen floor
We don't need a reason anymore
Let the city fade to static, love

[Outro]
Stay 'til the neon fades
Stay 'til the neon fades`,
  },
  {
    title: 'Dust on the Dashboard',
    style:
      'warm indie folk, male vocals, 92 bpm, fingerpicked acoustic guitar, pedal steel, stomp-clap percussion, road-trip nostalgia, singalong chorus',
    seconds: 90,
    lyrics: `[Verse 1]
Cracked windshield catching morning gold
Paper map and a story untold
Cooler full of nothing but cheap caffeine
Your bare feet up on the dashboard, seventeen

[Pre-Chorus]
Every mile is a little more free
The rearview mirror's got no hold on me

[Chorus]
Dust on the dashboard, sun in our eyes
Singing to the static till the radio dies
We don't know where we're going but we know who we are
Two wild hearts in a beat-up car

[Verse 2]
Gas station coffee and a county line
You drew a heart in the passenger window shine
Maybe we'll be famous, maybe we'll be broke
Either way we're gonna have a story to be told

[Chorus]
Dust on the dashboard, sun in our eyes
Singing to the static till the radio dies
We don't know where we're going but we know who we are
Two wild hearts in a beat-up car

[Bridge]
And if the engine quits in the middle of nowhere
I'll still be singing with my hand in your hair

[Outro]
Two wild hearts
Two wild hearts`,
  },
  {
    title: 'Afterglow',
    style:
      '90s R&B, smooth female vocals, 96 bpm, Rhodes piano, slap bass, finger snaps, lush harmonies, late-night city lights',
    seconds: 90,
    lyrics: `[Verse 1]
City lights are bleeding through the blinds
Your record's spinning slow in three-four time
You left your sweater on the bedroom floor
And I'm still catching feelings through the door

[Pre-Chorus]
Tell me something soft and true
Do you feel the afterglow too?

[Chorus]
Afterglow, afterglow
Every little thing you touch turns gold
Take it slow, take it slow
Let me hold the midnight in my soul
Afterglow, afterglow
Baby, don't you let the feeling go

[Verse 2]
Lipstick on a glass of lemonade
Every word you say is serenade
We could stay right here until the morning shows
Tangled in the rhythm of the afterglow

[Chorus]
Afterglow, afterglow
Every little thing you touch turns gold
Take it slow, take it slow
Let me hold the midnight in my soul
Afterglow, afterglow
Baby, don't you let the feeling go

[Outro]
Don't let it go
Don't let it go`,
  },
  {
    title: 'Paper Planes in July',
    style:
      'upbeat pop punk, male vocals, 164 bpm, distorted guitars, driving drums, anthem chorus, summer energy',
    seconds: 90,
    lyrics: `[Verse 1]
Sneakers hanging off the power line
Fireworks are burning through the sky
You wrote your number on my paper cup
I'm pretty sure I'm never growing up

[Pre-Chorus]
So throw it higher, watch it fly

[Chorus]
Paper planes in July
Crashing into summer skies
Say it now before we say goodbye
Paper planes in July

[Verse 2]
Bike bells ringing down the avenue
Every dumb idea was me and you
If the fall is gonna hurt a bit
At least we got a hell of a flight in

[Chorus]
Paper planes in July
Crashing into summer skies
Say it now before we say goodbye
Paper planes in July

[Outro]
Yeah, we're never coming down
Never coming down`,
  },
];

export const STYLE_IDEAS: { label: string; value: string }[] = [
  {
    label: 'Synth-pop',
    value: 'dreamy synth-pop, female vocals, 106 bpm, warm analog synths, gated drums, catchy chorus',
  },
  {
    label: 'Lo-fi',
    value: 'lo-fi hip-hop, mellow male vocals, 84 bpm, dusty piano, vinyl crackle, soft boom-bap drums',
  },
  {
    label: 'Indie folk',
    value: 'indie folk, warm male vocals, 92 bpm, fingerpicked acoustic guitar, foot stomps, gentle harmonies',
  },
  {
    label: '90s R&B',
    value: '90s R&B, smooth female vocals, 96 bpm, Rhodes piano, slap bass, finger snaps, lush harmonies',
  },
  {
    label: 'Cinematic pop',
    value: 'cinematic pop, powerful female vocals, 118 bpm, orchestral strings, big drums, soaring chorus',
  },
  {
    label: 'Country',
    value: 'modern country ballad, male vocals, 76 bpm, pedal steel guitar, acoustic guitar, heartfelt chorus',
  },
  {
    label: 'Pop punk',
    value: 'upbeat pop punk, male vocals, 164 bpm, distorted guitars, driving drums, anthem chorus',
  },
  {
    label: 'Afrobeat',
    value: 'afrobeat, male vocals, 104 bpm, bouncy log drums, bright guitar riffs, shakers, joyful chorus',
  },
  {
    label: 'Jazz lounge',
    value: 'smoky jazz lounge, female vocals, 88 bpm, upright bass, brushed drums, warm electric piano',
  },
];

export const SECTION_TAGS = ['Verse', 'Pre-Chorus', 'Chorus', 'Bridge', 'Outro'] as const;

export function presetToForm(preset: Preset): FormState {
  return {
    title: preset.title,
    style: preset.style,
    lyrics: preset.lyrics,
    instrumental: false,
    seconds: preset.seconds,
    language: 'auto',
  };
}

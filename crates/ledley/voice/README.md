# Potential AI voice

Two small networks listen to a singer and say how sure they are that a machine sings. When both together are sure
enough, the recording gets the flag **Potential AI voice** in Sort. No score changes and nothing is left out: the
owner asked for a flag that is "better than nothing", and that is what it is.

## What they are
- **NISQA-TTS 1.0** by Gabriel Mittag and Sebastian Möller (TU Berlin), made to tell how natural synthetic speech
  sounds.
- **DNSMOS P.808** (`model_v8.onnx`) by Microsoft, made to tell how good speech sounds once noise was taken out.

Both were made for speech. As they come, none of their scores tells a singer from a machine: with one false alarm
in 20, all ten scores together found 1 AI voice in 100. So both were taught further by `teach.py` and given a new last
layer. `voice.bin` holds what they learned, 357,494 numbers of 16 bits each. `../src/voice.rs` runs them on the four
loudest looks of four seconds, at 16 kHz, and agrees with PyTorch within 0.015.

## What they were taught on
1121 clips, 277 of real singers and 844 made by machines. Each was heard plain and through three made-up productions
(an equalizer, a compressor, a room and an MP3), so that the networks listen to the singer and not to the studio.
None of these recordings is in this repository.

| Voices | Real | AI |
| --- | --- | --- |
| Voice conversion of 2025, https://github.com/lesterphillip/svcc2025_demo | 32 | 288 |
| Voice conversion of 2022 and 2023, https://github.com/tkj516/self-supervised-singing-voice-conversion | 64 | 352 |
| RealSinger, 2022, https://github.com/realsinger/realsinger.github.io | 27 | 81 |
| DiffSinger in German, https://github.com/dongjiashu/diffsinger | 5 | 30 |
| WeSinger, 2022, https://github.com/zzw922cn/wesinger | | 27 |
| XiaoiceSing, 2020, https://github.com/xiaoicesing/xiaoicesing.github.io | 5 | 10 |
| Robot singers made here: eSpeak NG sung through the WORLD vocoder | | 56 |
| Professional vocals out of MUSDB18 | 144 | |

## How often they are right
The networks were taught again without some of the voices, and then met those, their singers and their systems, for the
first time. The flag goes up where the mean of both is over 1. In brackets: the same clips through the productions.

| Met for the first time | AI voices flagged | Real singers flagged |
| --- | --- | --- |
| Voice conversion of 2025 | 25 % (20) | 6 % (6) |
| Voice conversion of 2022 and 2023 | 2 % (2) | 0 % (1) |
| RealSinger | 30 % (21) | 0 % (1) |
| DiffSinger in German | 20 % (19) | 0 % (0) |
| WeSinger | 59 % (16) | |
| XiaoiceSing | 70 % (47) | 0 % (0) |
| Robot singers | 34 % (15) | |
| Professional vocals | | 24 % (26) |
| **Mean of the rows** | **34 % (20)** | **5 % (6)** |

Of systems and singers they know, but other songs (a fifth of all clips was kept away), they flagged 54 % of 181 AI
voices and 5 % of 61 real ones, and 6 % of the 32 professional vocals among those.

So most AI voices are missed, one kind nearly always. A real singer is flagged about once in 20, and more often where
the singing is of a kind they never heard: professional vocals went from one in four to one in 16 once others of their
kind were in the teaching.

## Limits
- Suno and Udio have not been tried, and no voice cloned from the owner's own singers has.
- They hear nothing over 8 kHz. Real singers through a telephone fooled them (4 of 10), so a recording whose highs end
  at a wall under 6 kHz gets no flag.
- They listen only to files named as voices, or on tracks named so.

## Teaching them again
`teach.py` tells how to lay out the clips; recordings that the owner knows to be real or AI would help most. The
networks they start from are NISQA's `weights/nisqa_tts.tar` and `speechmos/dnsmos_models/model_v8.onnx` of the
package speechmos 0.0.1.1. It takes about ten minutes on four cores. Keep some voices away first (`--without`), and
write down here what comes out.

## Licences
`LICENCES.txt`, which also lies in the folder that the owner unzips. NISQA's weights, and so the changed ones here, are
under CC BY-NC-SA 4.0: **not for commercial use**. DNSMOS is under the MIT licence.

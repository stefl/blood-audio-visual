import { JsAnalyser } from "../../src/js-analyser.ts";
import { Motion } from "../../src/motion.ts";
import { Renderer } from "../../src/renderer.ts";

/** Plays the track in silence up to `second` and draws that one frame, so a picture can be checked without a graphics card. */
async function still(seconds: number[]): Promise<string[]> {
  const canvas = document.querySelector("canvas")!;
  const renderer = await Renderer.create(canvas);
  const track = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await (await fetch("/lub-dub.mp3")).arrayBuffer());
  const left = track.getChannelData(0), right = track.getChannelData(1);
  const analyser = new JsAnalyser(48000), motion = new Motion(false), pictures: string[] = [];
  let at = 0;
  for (let frame = 0; pictures.length < seconds.length; frame++) {
    for (const end = Math.floor((frame + 1) * 800); at + 128 <= end; at += 128) analyser.process(left.subarray(at, at + 128), right.subarray(at, at + 128));
    const now = motion.step(analyser.out, 1 / 60);
    if (frame / 60 >= seconds[pictures.length]!) {
      renderer.render(now);
      pictures.push(canvas.toDataURL("image/png"));
    }
  }
  return pictures;
}
Object.assign(window, { still });

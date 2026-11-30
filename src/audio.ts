import type { Craft } from './session'

export function createAudio() {
  const audio=new AudioContext()
  const volume=audio.createGain()
  volume.gain.value=0
  const filter=audio.createBiquadFilter()
  filter.type='lowpass'
  filter.frequency.value=230
  const engine=audio.createGain()
  engine.gain.value=0
  const noise=audio.createBuffer(1,audio.sampleRate*3,audio.sampleRate)
  const samples=noise.getChannelData(0)
  let wind=0
  for(let i=0;i<samples.length;i++){
    wind=.91*wind+(Math.random()*2-1)*.09
    samples[i]=wind
  }
  const source=audio.createBufferSource()
  source.buffer=noise;source.loop=true
  source.connect(filter).connect(engine).connect(volume).connect(audio.destination)
  source.start()
  let phase:string|undefined
  return {
    resume:()=>audio.resume(),
    update(craft:Craft, gain:number, paused:boolean) {
      const now=audio.currentTime
      const vacuum=craft.primary!=='Earth'||craft.q<15 && craft.flightTime>80
      const roar=paused?0:craft.throttle*(vacuum?.085:.68)+Math.min(.13,craft.q/300000)
      volume.gain.setTargetAtTime(gain,now,.08)
      engine.gain.setTargetAtTime(roar,now,.10)
      filter.frequency.setTargetAtTime(80+250*craft.throttle+Math.min(170,craft.q/200),now,.14)
      if(!paused&&phase!==undefined&&phase!==craft.phase && (['Ship ascent','Tower catch','Landing burn','Surface impact','Indian Ocean splashdown'].includes(craft.phase)||craft.phase.startsWith('Landed at'))){
        const osc=audio.createOscillator(), pulse=audio.createGain()
        osc.frequency.setValueAtTime(62,now);osc.frequency.exponentialRampToValueAtTime(24,now+.35)
        pulse.gain.setValueAtTime(.12,now);pulse.gain.exponentialRampToValueAtTime(.001,now+.39)
        osc.connect(pulse).connect(volume);osc.start();osc.stop(now+.41)
      }
      phase=craft.phase
    },
    close:()=>audio.close(),
  }
}

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { LiveProgram, liveProgramArgs } from '../lib/program.mjs';
import { automationOptions } from '../lib/events.mjs';
import { findFont, probeEncoder, outputArgs } from '../lib/encoder.mjs';
const font = findFont(), ready = probeEncoder('ffmpeg', font).ready;
test('real encoded popups and consecutive scorecards each occupy exactly 60 frames', { skip: !ready, timeout: 45000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boundary-program-test-')); let p;
  try {
    const source = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=0x19523b:s=1920x1080:r=30',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100', '-t', '7', '-c:v', 'libx264', '-threads', '2', '-preset', 'ultrafast', '-g', '30',
      '-c:a', 'aac', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1'], { maxBuffer: 15_000_000, timeout: 10000 });
    assert.equal(source.status, 0, source.stderr.toString());
    const score = { clubId: '300', matchId: '986', innings: '1', batting: 'ICAT', bowling: 'RBCC', runs: '100', wickets: '3', overs: '10', status: 'live', fetchedAt: Date.now(), batters: [] };
    p = new LiveProgram({ binary: 'ffmpeg', font, dir, mimeType: 'video/mp4', options: automationOptions(), bitrateKbps: 5000, score, overlay: false, realtime: false });
    const phases = [], failures = [], output = [];
    p.on('graphic', g => phases.push({ frame: p.outputFrames, type: g?.type || null })); p.on('failure', m => failures.push(m)); p.encoder.stdout.on('data', b => output.push(b));
    const cards = { batting: [{ name: 'Batter A', runs: '50', balls: '35', fours: '5', sixes: '1' }], bowling: [{ name: 'Bowler B', overs: '2', runs: '14', wickets: '1' }], complete: true, battingTeam: 'ICAT', bowlingTeam: 'RBCC' };
    p.enqueue({ type: 'team', milestone: 100, title: 'ICAT', frames: 60 });
    p.enqueue({ type: 'batting', cards, over: 10, frames: 60 }); p.enqueue({ type: 'bowling', cards, over: 10, frames: 60 });
    const closed = new Promise(resolve => p.encoder.once('close', resolve)); p.startFrames(); p.encoder.stdin.end(source.stdout);
    const timeout = setTimeout(() => p.stop(false), 28000); await closed; clearTimeout(timeout);
    assert.deepEqual(failures, []);
    assert.deepEqual(phases.slice(0, 6), [{ frame: 0, type: 'team' }, { frame: 60, type: null }, { frame: 60, type: 'batting' }, { frame: 120, type: null }, { frame: 120, type: 'bowling' }, { frame: 180, type: null }]);
    const file = path.join(dir, 'program.flv'); fs.writeFileSync(file, Buffer.concat(output));
    const probe = spawnSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-of', 'json', file], { encoding: 'utf8', timeout: 10000 });
    assert.equal(probe.status, 0, probe.stderr); const streams = JSON.parse(probe.stdout).streams;
    const encodedFrames = Number(streams[0].nb_read_frames);
    // AAC packet padding can extend the final held frame by one 30fps tick.
    assert.ok(encodedFrames >= 210 && encodedFrames <= 211, `Unexpected frame count: ${encodedFrames}`); assert.equal(streams[0].r_frame_rate, '30/1');
    assert.equal(streams[0].width, 1920); assert.equal(streams[0].height, 1080); assert.ok(streams.some(s => s.codec_name === 'aac'));
    // Camera green at this coordinate, milestone panel blue for exactly the first 60 encoded frames.
    const pixels = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'crop=2:2:600:450,scale=1:1,format=rgb24', '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1'], { timeout: 10000 });
    assert.equal(pixels.status, 0); const greens = [...pixels.stdout].filter((_, i) => i % 3 === 1);
    assert.equal(greens.length, encodedFrames);
    assert.ok(greens.slice(0, 180).every(g => g < 60)); assert.ok(greens[180] > 60, `Live camera should return after the cards: ${greens[180]}`);
  } finally { p?.stop(false); fs.rmSync(dir, { recursive: true, force: true }); }
});
test('live encoder has no video history, clip export or source substitution API', { skip: !ready }, () => {
  for (const name of ['selectClip','storeClip','exportClip','replay','markBall']) assert.equal(typeof LiveProgram.prototype[name], 'undefined');
});
test('live-only encoder accepts Android WebM/Opus and preserves native 720p with AAC audio', {skip:!ready,timeout:20000}, async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mk97-live-webm-'));let p;
  try{
    const input=spawnSync('ffmpeg',['-v','error','-f','lavfi','-i','color=0x19523b:s=1280x720:r=30','-f','lavfi','-i','sine=sample_rate=48000','-t','1','-c:v','libvpx','-deadline','realtime','-cpu-used','8','-threads','2','-b:v','1000k','-c:a','libopus','-f','webm','pipe:1'],{timeout:10000,maxBuffer:8_000_000});assert.equal(input.status,0,input.stderr.toString());
    p=new LiveProgram({binary:'ffmpeg',font,dir,mimeType:'video/webm;codecs=vp8,opus',options:automationOptions(),bitrateKbps:4500,width:1280,height:720,overlay:false,realtime:false});
    const output=[],errors=[];p.encoder.stdout.on('data',b=>output.push(b));p.on('failure',m=>errors.push(m));
    const done=new Promise(resolve=>p.encoder.once('close',resolve));p.startFrames();p.encoder.stdin.end(input.stdout);
    const timer=setTimeout(()=>p.stop(false),10000);const code=await done;clearTimeout(timer);assert.equal(code,0);assert.deepEqual(errors,[]);
    const file=path.join(dir,'live.flv');fs.writeFileSync(file,Buffer.concat(output));
    const result=spawnSync('ffprobe',['-v','error','-show_streams','-of','json',file],{encoding:'utf8',timeout:5000});assert.equal(result.status,0,result.stderr);
    const streams=JSON.parse(result.stdout).streams;assert.equal(streams[0].width,1280);assert.equal(streams[0].height,720);assert.equal(streams[0].r_frame_rate,'30/1');assert.ok(streams.some(s=>s.codec_name==='aac'));
  }finally{p?.stop(false);fs.rmSync(dir,{recursive:true,force:true});}
});
test('portrait native camera encodes a landscape program with a bottom score, full source framing and AAC', {skip:!ready,timeout:20000}, async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mk97-portrait-'));let p;
  try{
    const input=spawnSync('ffmpeg',['-v','error','-f','lavfi','-i','color=0x19523b:s=1080x1920:r=30','-f','lavfi','-i','sine=sample_rate=44100','-t','1','-c:v','libx264','-threads','2','-preset','ultrafast','-c:a','aac','-movflags','frag_keyframe+empty_moov+default_base_moof','-f','mp4','pipe:1'],{timeout:10000,maxBuffer:8_000_000});assert.equal(input.status,0,input.stderr.toString());
    const score={clubId:'123',matchId:'456',innings:'1',batting:'QA A',bowling:'QA B',runs:'123',wickets:'4',overs:'15.2',status:'live',fetchedAt:Date.now(),batters:[{name:'A very long player surname & more',runs:'50',balls:'30'}],balls:['4','1','Wd','.','6','W']};
    p=new LiveProgram({binary:'ffmpeg',font,dir,mimeType:'video/mp4',options:automationOptions(),bitrateKbps:5000,score,overlay:true,realtime:false});
    const output=[],failures=[];p.encoder.stdout.on('data',b=>output.push(b));p.on('failure',m=>failures.push(m));
    const done=new Promise(resolve=>p.encoder.once('close',resolve));p.startFrames();p.encoder.stdin.end(input.stdout);
    const timer=setTimeout(()=>p.stop(false),10000);const code=await done;clearTimeout(timer);assert.equal(code,0);assert.deepEqual(failures,[]);
    const file=path.join(dir,'portrait.flv');fs.writeFileSync(file,Buffer.concat(output));
    const probe=spawnSync('ffprobe',['-v','error','-show_streams','-of','json',file],{encoding:'utf8',timeout:5000});assert.equal(probe.status,0,probe.stderr);
    const streams=JSON.parse(probe.stdout).streams;assert.equal(streams[0].width,1920);assert.equal(streams[0].height,1080);assert.ok(streams.some(s=>s.codec_name==='aac'));
    const pixel=(x,y)=>{const r=spawnSync('ffmpeg',['-v','error','-i',file,'-vf',`crop=2:2:${x}:${y},scale=1:1,format=rgb24`,'-frames:v','1','-f','rawvideo','pipe:1'],{timeout:5000});assert.equal(r.status,0);return [...r.stdout];};
    const center=pixel(960,400),side=pixel(200,400),bottom=pixel(40,1076);
    assert.ok(center[1]>60,'portrait camera remains visible');assert.ok(side.every(v=>v<15),'Fit preserves the full portrait source with side bars');
    assert.ok(bottom[2]>15,'the score strip reaches the bottom of the encoded frame');
  }finally{p?.stop(false);fs.rmSync(dir,{recursive:true,force:true});}
});

for (const [width,height] of [[1920,1080],[480,854]]) test(`Instagram portrait conversion keeps a ${width} × ${height} program score at the bottom`, {skip:!ready,timeout:15000},()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mk97-portrait-output-'));
  try{
    const source=spawnSync('ffmpeg',['-v','error','-f','lavfi','-i',`color=0x19523b:s=${width}x${height}:r=30`,'-vf',`drawbox=x=0:y=${height-80}:w=iw:h=80:color=blue:t=fill`,'-t','1','-c:v','libx264','-threads','2','-preset','ultrafast','-f','flv','pipe:1'],{timeout:6000,maxBuffer:8_000_000});assert.equal(source.status,0,source.stderr.toString());
    const output=path.join(dir,'instagram.flv');
    const converted=spawnSync('ffmpeg',outputArgs({id:'instagram',url:output}),{input:source.stdout,timeout:6000,maxBuffer:2_000_000});assert.equal(converted.status,0,converted.stderr.toString());
    const probe=spawnSync('ffprobe',['-v','error','-show_streams','-of','json',output],{encoding:'utf8',timeout:3000});assert.equal(probe.status,0,probe.stderr);
    const video=JSON.parse(probe.stdout).streams[0];assert.equal(video.width,720);assert.equal(video.height,1280);
    const pixel=spawnSync('ffmpeg',['-v','error','-i',output,'-vf','crop=2:2:360:1270,scale=1:1,format=rgb24','-frames:v','1','-f','rawvideo','pipe:1'],{timeout:3000});assert.equal(pixel.status,0);assert.ok(pixel.stdout[2]>180&&pixel.stdout[0]<40,'blue score marker remains at the portrait output bottom');
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('liveProgramArgs supports cloud superfast/ultrafast presets, low graphicFps and Cool Mode 24fps', () => {
  const args = liveProgramArgs({ mimeType: 'video/webm;codecs=vp8,opus', width: 1280, height: 720, bitrateKbps: 1800, preset: 'superfast', fps: 24, graphicFps: 2, threads: 1, audioBitrateKbps: 96 });
  assert.equal(args[args.indexOf('-preset') + 1], 'superfast');
  assert.equal(args[args.indexOf('-profile:v') + 1], 'high');
  assert.equal(args[args.indexOf('-threads') + 1], '1');
  assert.equal(args[args.indexOf('-framerate') + 1], '2');
  assert.equal(args[args.indexOf('-g') + 1], '48');
  assert.equal(args[args.indexOf('-b:a') + 1], '96k');
  assert.equal(args[args.indexOf('-f') + 1], 'matroska');
  const fc = args[args.indexOf('-filter_complex') + 1];
  assert.match(fc, /fps=24/);
  assert.match(fc, /overlay=shortest=1:format=auto/);
  const ultra = liveProgramArgs({ preset: 'ultrafast' });
  assert.equal(ultra.includes('-profile:v'), false);
});

test('cloud low-CPU profile (superfast, 1 thread, 24fps, 2fps graphics overlay) encodes valid FLV with burned score', { skip: !ready, timeout: 25000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mk97-cloud-profile-')); let p;
  try {
    const input = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=0x19523b:s=1280x720:r=24',
      '-f', 'lavfi', '-i', 'sine=sample_rate=44100', '-t', '2', '-c:v', 'libx264', '-threads', '2', '-preset', 'ultrafast',
      '-c:a', 'aac', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1'], { timeout: 10000, maxBuffer: 8_000_000 });
    assert.equal(input.status, 0, input.stderr.toString());
    const score = { clubId: '300', matchId: '1004', innings: '1', batting: 'ALL', bowling: 'YOR', runs: '88', wickets: '2', overs: '11.4', status: 'live', fetchedAt: Date.now(), batters: [] };
    p = new LiveProgram({ binary: 'ffmpeg', font, dir, mimeType: 'video/mp4', options: automationOptions(), bitrateKbps: 1800, audioBitrateKbps: 96, width: 1280, height: 720, preset: 'superfast', fps: 24, graphicFps: 2, threads: 1, filterThreads: 1, score, overlay: true, realtime: false });
    const output = [], failures = [];
    p.encoder.stdout.on('data', b => output.push(b)); p.on('failure', m => failures.push(m));
    const done = new Promise(resolve => p.encoder.once('close', resolve)); p.startFrames(); p.encoder.stdin.end(input.stdout);
    const timer = setTimeout(() => p.stop(false), 18000); const code = await done; clearTimeout(timer);
    assert.equal(code, 0); assert.deepEqual(failures, []);
    const file = path.join(dir, 'cloud.flv'); fs.writeFileSync(file, Buffer.concat(output));
    const probe = spawnSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', file], { encoding: 'utf8', timeout: 5000 });
    assert.equal(probe.status, 0, probe.stderr);
    const streams = JSON.parse(probe.stdout).streams;
    assert.equal(streams[0].width, 1280); assert.equal(streams[0].height, 720); assert.equal(streams[0].r_frame_rate, '24/1');
    assert.ok(streams.some(s => s.codec_name === 'aac'));
  } finally { p?.stop(false); fs.rmSync(dir, { recursive: true, force: true }); }
});

#!/usr/bin/env node
// Syncs extension/shader.js (Parallax 4D + Two-Hemisphere Orbit 3D GLSL, PALETTE_DATA,
// PARALLAX_LAYERS, ORBIT_PLUMES) into preview/live-shader-preview.html.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shaderPath = path.join(root, 'extension', 'shader.js');
const htmlPath = path.join(root, 'preview', 'live-shader-preview.html');

const mod = await import(pathToFileURL(shaderPath).href + '?v=' + Date.now());

function toWebGLFrag(decls, code) {
  const body = code
    .replaceAll('cogl_tex_coord_in[0].xy', 'v_uv')
    .replaceAll('cogl_color_out', 'gl_FragColor');
  return `precision highp float;\nvarying vec2 v_uv;\n${decls}\nvoid main() {\n${body}\n}\n`;
}

const fragParallax = toWebGLFrag(mod.WATERCOLOR_GLSL_DECLARATIONS, mod.WATERCOLOR_GLSL_CODE);
const fragOrbit = toWebGLFrag(mod.ORBIT_GLSL_DECLARATIONS, mod.ORBIT_GLSL_CODE);

const lines = fs.readFileSync(htmlPath, 'utf8').split('\n');
let hitParallax = false;
let hitOrbit = false;
let hitPal = false;
let hitParallaxLayers = false;
let hitPlumes = false;

for (let i = 0; i < lines.length; i++) {
  if (lines[i].startsWith('const FRAG_PARALLAX = ')) {
    lines[i] = 'const FRAG_PARALLAX = ' + JSON.stringify(fragParallax) + ';';
    hitParallax = true;
  } else if (lines[i].startsWith('const FRAG_ORBIT = ')) {
    lines[i] = 'const FRAG_ORBIT = ' + JSON.stringify(fragOrbit) + ';';
    hitOrbit = true;
  } else if (lines[i].startsWith('const PALETTE_DATA = ')) {
    lines[i] = 'const PALETTE_DATA = ' + JSON.stringify(mod.PALETTE_DATA) + ';';
    hitPal = true;
  } else if (lines[i].startsWith('const PARALLAX_LAYERS = ')) {
    lines[i] = 'const PARALLAX_LAYERS = ' + JSON.stringify(mod.PARALLAX_LAYERS) + ';';
    hitParallaxLayers = true;
  } else if (lines[i].startsWith('const ORBIT_PLUMES = ')) {
    lines[i] = 'const ORBIT_PLUMES = ' + JSON.stringify(mod.ORBIT_PLUMES) + ';';
    hitPlumes = true;
  }
}

if (!hitParallax) throw new Error('const FRAG_PARALLAX line not found in ' + htmlPath);
if (!hitOrbit) throw new Error('const FRAG_ORBIT line not found in ' + htmlPath);
if (!hitPal) throw new Error('const PALETTE_DATA line not found in ' + htmlPath);
if (!hitParallaxLayers) throw new Error('const PARALLAX_LAYERS line not found in ' + htmlPath);
if (!hitPlumes) throw new Error('const ORBIT_PLUMES line not found in ' + htmlPath);

fs.writeFileSync(htmlPath, lines.join('\n'), 'utf8');
console.log(
  `Synced v4 Turbo Parallax (${fragParallax.length} chars) + Orbit 3D (${fragOrbit.length} chars, ${mod.ORBIT_PLUMES.length} plumes) into ${path.relative(root, htmlPath)}`
);

#!/usr/bin/env node
// Syncs extension/shader.js into preview/live-shader-preview.html
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shaderPath = path.join(root, 'extension', 'shader.js');
const htmlPath = path.join(root, 'preview', 'live-shader-preview.html');

const mod = await import(pathToFileURL(shaderPath).href + '?v=' + Date.now());
const body = mod.WATERCOLOR_GLSL_CODE
  .replaceAll('cogl_tex_coord_in[0].xy', 'v_uv')
  .replaceAll('cogl_color_out', 'gl_FragColor');
const frag = `precision highp float;\nvarying vec2 v_uv;\n${mod.WATERCOLOR_GLSL_DECLARATIONS}\nvoid main() {\n${body}\n}\n`;

const lines = fs.readFileSync(htmlPath, 'utf8').split('\n');
let replaced = false;
for (let i = 0; i < lines.length; i++) {
  if (lines[i].startsWith('const FRAG = ')) {
    lines[i] = 'const FRAG = ' + JSON.stringify(frag) + ';';
    replaced = true;
    break;
  }
}
if (!replaced) throw new Error('const FRAG line not found in ' + htmlPath);
fs.writeFileSync(htmlPath, lines.join('\n'), 'utf8');
console.log(`Synced shader into ${path.relative(root, htmlPath)} (${frag.length} chars)`);

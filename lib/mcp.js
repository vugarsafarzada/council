// Council: the tools an agent uses to put files into the chat, to work in the connected folder and, for Codex,
// to open chat files (MCP over local HTTP).
// Each turn gets its own random token, so an agent can only attach to its own message.
// Author: Vugar Safarzada
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { saveFromUrl, saveFromDisk, savePdf, saveText, extOf, cleanName, pdfText, pdfPages } from './files.js';
import { stripEmDash } from '../public/shared/text.js';
import { WORK_TOOLS } from './workspace.js';

const str = (description) => ({ type: 'string', description });
const tool = (name, description, properties) => ({
  name, description, inputSchema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
});

const TOOLS = [
  tool('share_pdf', 'Attach a formatted PDF document to your message. Use for plans, briefs, reports and contracts.', {
    title: str('Document title'), markdown: str('Document body in Markdown. Do not repeat the title.'),
  }),
  tool('share_image', 'Attach an image you draw yourself as SVG: diagram, wireframe, chart, sketch, logo idea.', {
    filename: str('File name without extension'),
    svg: str('Complete standalone <svg> with xmlns and viewBox, a solid background, readable text, no scripts and no external resources. Use #f7f4f3 as the background, #b2b6bd for secondary surfaces, #080708 for text and lines, and #fdc600 and #ffe831 as accent fills, unless colour is the subject. Text is always #080708, except #f7f4f3 on a #080708 fill.'),
  }),
  tool('share_media', 'Attach a photo, PDF, audio or video file that already exists on the public web.', {
    url: str('Direct https link to the file itself, not to a page that contains it'),
  }),
  tool('share_saved', 'Attach an image, PDF, audio or video file that is on this computer, for example a screenshot or a recording you saved.', {
    path: str('Path of the file. Relative paths start from the connected project folder. Save new files under .council/tmp/ there, or in the system temp folder.'),
  }),
  tool('share_file', 'Attach a plain text file.', {
    filename: str('Name ending in .md, .txt, .csv or .json'), content: str('File content'),
  }),
];

/** Every member can keep what the boss taught it. The council decides whether it is saved at once or asked about first. */
const LEARN = tool('remember_lesson', 'Write a lesson into your learning log, so you apply it in every topic from now on. Use it when the boss criticises or corrects something you did, praises or likes it, or states a lasting wish.', {
  lesson: str('One sentence in the language of the chat: an instruction to your future self that also holds in other topics, for example "Give the total first, then the details". No names, numbers or private details of this topic.'),
  kind: { type: 'string', enum: ['mistake', 'dislike', 'like', 'preference'], description: 'mistake: the boss pointed out an error. dislike: the boss did not like something. like: the boss liked or praised something. preference: a lasting wish of the boss.' },
  scope: { type: 'string', enum: ['self', 'everyone'], description: 'everyone only when the boss says it is for all members or it is about how the whole room works' },
  message: { type: 'integer', description: 'number of the message of the boss the lesson comes from, or of your message the boss reacted to. 0 for a mistake you noticed yourself: the boss is asked first then.' },
  replaces: str('Only when the boss told you to change an existing lesson: the id of that lesson, as shown in your instructions ("id ..."). The old lesson is removed and this one takes its place. Leave it out otherwise.'),
});
// `replaces` is used only rarely, so it is not required.
LEARN.inputSchema.required = LEARN.inputSchema.required.filter((k) => k !== 'replaces');
const LEARN_LIMIT = 3;

/** Claude has its own Read tool. Codex has no disk access, so it gets this one. */
const OPEN_FILE = {
  name: 'open_file', description: 'Open a file that belongs to this chat or to one of your skill folders. Images and PDF pages come back as pictures.',
  inputSchema: {
    type: 'object', required: ['path'], additionalProperties: false,
    properties: {
      path: str('Path exactly as written in the chat, or inside a skill folder'),
      offset: { type: 'integer', description: 'Text files and the text of PDF files: first character to return' },
      page: { type: 'integer', description: 'PDF files: show this page and the next two as pictures. Without it you get the text.' },
    },
  },
};
const CHUNK = 60_000;

/** `roots[0]` is the folder relative paths start from. Nothing outside the roots can be opened. */
async function openFile(roots, args) {
  let real = null;
  try { real = fs.realpathSync(path.resolve(roots[0], String(args.path))); } catch { /* handled below */ }
  const inside = real && roots.some((root) => real.startsWith(fs.realpathSync(root) + path.sep));
  if (!inside || !fs.statSync(real).isFile()) throw new Error('There is no such file in this chat.');
  const text = (value) => ({ type: 'text', text: value });
  const image = (data, mimeType) => ({ type: 'image', data: data.toString('base64'), mimeType });
  const part = (body) => {
    const start = args.offset ?? 0;
    const rest = body.length - start - CHUNK;
    return [text(body.slice(start, start + CHUNK) + (rest > 0 ? `\n[${rest} more characters, continue with offset ${start + CHUNK}]` : ''))];
  };
  const ext = extOf(real);
  const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }[ext];
  if (mime) {
    if (fs.statSync(real).size > 15 * 1024 * 1024) throw new Error('The image is too large to open.');
    return [image(fs.readFileSync(real), mime)];
  }
  if (ext === 'pdf') {
    const body = args.page ? '' : await pdfText(real);
    if (body.trim().length > 40) return part(body);
    return (await pdfPages(real, args.page ?? 1, 3)).map((data) => image(data, 'image/png'));
  }
  const data = fs.readFileSync(real);
  if (data.subarray(0, 4000).includes(0)) throw new Error('This file type cannot be read.');
  return part(data.toString('utf8'));
}

export class Toolbox {
  constructor() { this.turns = new Map(); }

  /**
   * `dir` receives new attachments. `roots` lists readable folders and is only given to agents without a Read tool.
   * `work` is the WorkTurn of a topic with a connected folder. `saved` says where share_saved may take files from: { roots, hidden, allowed }, see saveFromDisk.
   */
  open({ dir, roots = null, saved = null, agentName, lang, work = null, learn = null }) {
    const token = randomUUID();
    this.turns.set(token, { dir, roots, saved, agentName, lang, work, learn, learned: 0, attachments: [] });
    return token;
  }

  close(token) {
    const turn = this.turns.get(token);
    this.turns.delete(token);
    return turn?.attachments ?? [];
  }

  /** Handles one JSON-RPC message. Returns null for notifications, undefined for an unknown token. */
  async handle(token, message) {
    const turn = this.turns.get(token);
    if (!turn) return undefined;
    if (message?.id === undefined) return null;
    const reply = (result) => ({ jsonrpc: '2.0', id: message.id, result });
    switch (message.method) {
      case 'initialize':
        return reply({ protocolVersion: message.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'council', version: '1.0.0' } });
      case 'ping': return reply({});
      case 'tools/list': return reply({ tools: [...(turn.roots ? [OPEN_FILE] : []), ...TOOLS, ...(turn.learn ? [LEARN] : []), ...(turn.work?.tools ?? [])] });
      case 'tools/call': {
        try {
          if (turn.work && WORK_TOOLS.has(message.params?.name)) {
            const result = await turn.work.call(message.params.name, message.params.arguments ?? {});
            return reply({ content: result.file ? await openFile([turn.work.root], { path: result.file, page: result.page }) : [{ type: 'text', text: result }] });
          }
          if (turn.learn && message.params?.name === 'remember_lesson') {
            if (turn.learned >= LEARN_LIMIT) throw new Error(`At most ${LEARN_LIMIT} lessons in one turn. Keep the most important ones.`);
            const text = await turn.learn(message.params.arguments ?? {});
            turn.learned++;
            return reply({ content: [{ type: 'text', text }] });
          }
          if (turn.roots && message.params?.name === 'open_file') return reply({ content: await openFile(turn.roots, message.params.arguments ?? {}) });
          if (turn.attachments.length >= 6) throw new Error('One message can carry at most 6 files.');
          const text = await this.call(turn, message.params?.name, message.params?.arguments ?? {});
          return reply({ content: [{ type: 'text', text }] });
        } catch (error) {
          return reply({ content: [{ type: 'text', text: `Failed: ${error.message}` }], isError: true });
        }
      }
      default:
        return { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } };
    }
  }

  async call(turn, name, args) {
    const add = (attachment) => {
      turn.attachments.push(attachment);
      return `Attached: ${attachment.name}. It will appear with your message, so do not paste its content there.`;
    };
    if (name === 'share_pdf') {
      const title = stripEmDash(args.title).trim() || 'Document';
      const markdown = stripEmDash(args.markdown);
      try {
        return add(await savePdf(turn.dir, title, markdown, turn.agentName, turn.lang));
      } catch (error) {
        if (error.message !== 'no-browser') throw error;
        add(saveText(turn.dir, `${title.slice(0, 80)}.md`, `# ${title}\n\n${markdown}`));
        return 'No browser is installed to render PDF, so the document was attached as a Markdown file. Say so in your message.';
      }
    }
    if (name === 'share_image') {
      const svg = stripEmDash(args.svg).trim();
      if (!/^(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(svg) || !/<\/svg>$/i.test(svg)) throw new Error('svg must be one complete <svg> element.');
      if (!/xmlns=/.test(svg)) throw new Error('The <svg> element needs xmlns="http://www.w3.org/2000/svg".');
      return add(saveText(turn.dir, `${cleanName(args.filename, 'image').replace(/\.\w+$/, '')}.svg`, svg));
    }
    if (name === 'share_media') return add(await saveFromUrl(turn.dir, String(args.url)));
    if (name === 'share_saved') {
      if (!turn.saved?.roots?.length) throw new Error('Files cannot be shared from disk here.');
      return add(await saveFromDisk(turn.dir, turn.saved, args.path));
    }
    if (name === 'share_file') {
      if (!['md', 'txt', 'csv', 'json'].includes(extOf(String(args.filename)))) throw new Error('Only .md, .txt, .csv and .json are allowed.');
      return add(saveText(turn.dir, args.filename, stripEmDash(args.content)));
    }
    throw new Error('Unknown tool.');
  }
}

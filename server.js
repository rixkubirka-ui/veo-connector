// Veo Connector — a hosted remote MCP server (Streamable HTTP) that wraps the
// RoyalTechno async generation API. Each user adds the same URL in Claude and
// sets their OWN key via a request header: Authorization: Bearer rt_live_...
//
// No OAuth, no database: the key is read per request from the header and used
// to call RoyalTechno. Video is async (submit_videos -> job ids, check_jobs ->
// result URLs) so a single tool call never hits Claude's 5-minute timeout.

import express from 'express';
import { randomUUID } from 'crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

const API_BASE = 'https://api.royaltechno.cc';
const UA = 'veo-connector/1.0';

async function rtPost(key, p, body) {
  const r = await fetch(API_BASE + p, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'User-Agent': UA, 'Idempotency-Key': randomUUID() },
    body: JSON.stringify(body || {}),
  });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t }; }
  return { status: r.status, body: j };
}
async function rtGet(key, p) {
  const r = await fetch(API_BASE + p, { headers: { Authorization: 'Bearer ' + key, 'User-Agent': UA } });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t }; }
  return { status: r.status, body: j };
}

function keyFromReq(req) {
  const h = req.headers['authorization'] || '';
  const m = /^Bearer\s+(.+)$/i.exec(h);
  let k = m ? m[1].trim() : '';
  if (!k && req.headers['x-rt-key']) k = String(req.headers['x-rt-key']).trim();
  return k;
}

function urlOf(output) {
  if (!output) return null;
  if (output.url) return output.url;
  if (output.videos && output.videos[0]) return output.videos[0].url;
  if (output.images && output.images[0]) return output.images[0].url;
  return null;
}

function makeServer(key) {
  const server = new McpServer({ name: 'veo-connector', version: '1.0.0' });
  const needKey = () => {
    if (!key) throw new Error('No API key. In the connector settings add a request header "Authorization: Bearer <your rt_live_ key>".');
  };

  server.registerTool('submit_videos', {
    title: 'Submit generations',
    description: 'Submit one or many prompts for generation and return job ids IMMEDIATELY. Works for video (veo-3.1, seedance-2.0, omni-flash), images (nano-banana-pro, seedream-4.6) and voiceover (eleven-v3). Video takes minutes — then call check_jobs with the returned ids to get the finished file URLs. Default model veo-3.1. Submit at most 40 per call.',
    inputSchema: {
      prompts: z.array(z.string()).min(1).describe('List of prompts, one clip each (for audio models, the text to speak).'),
      model: z.string().optional().describe('Model id. Default veo-3.1.'),
      aspect_ratio: z.enum(['landscape', 'portrait']).optional().describe('landscape = 16:9, portrait = 9:16.'),
      resolution: z.string().optional().describe('e.g. 720p or 1080p for Veo.'),
    },
  }, async ({ prompts, model, aspect_ratio, resolution }) => {
    needKey();
    const m = model || 'veo-3.1';
    const out = [];
    for (const p of prompts.slice(0, 40)) {
      const input = { prompt: p };
      if (aspect_ratio) input.aspect_ratio = aspect_ratio;
      if (resolution) input.resolution = resolution;
      const r = await rtPost(key, '/v1/jobs', { model: m, input: input });
      if (r.status === 201) out.push({ prompt: p, job_id: r.body.id, status: r.body.status });
      else out.push({ prompt: p, error: (r.body && r.body.error) ? (r.body.error.code + ': ' + r.body.error.message) : ('HTTP ' + r.status) });
    }
    const ids = out.filter((x) => x.job_id).map((x) => x.job_id);
    return { content: [{ type: 'text', text: 'Submitted ' + ids.length + ' / ' + prompts.length + ' jobs. Call check_jobs later with these ids.\n\n' + JSON.stringify({ job_ids: ids, details: out }, null, 2) }] };
  });

  server.registerTool('check_jobs', {
    title: 'Check jobs',
    description: 'Check the status of job ids from submit_videos. Returns each job status and, when ready (status "succeeded"), the public URL of the finished file. Poll every ~30s for video; do not resubmit.',
    inputSchema: { job_ids: z.array(z.string()).min(1).describe('The job ids returned by submit_videos.') },
  }, async ({ job_ids }) => {
    needKey();
    const out = [];
    for (const id of job_ids.slice(0, 60)) {
      const r = await rtGet(key, '/v1/jobs/' + id);
      if (r.status === 200) {
        const j = r.body;
        out.push({ job_id: id, status: j.status, url: j.status === 'succeeded' ? urlOf(j.output) : null, error: j.error ? j.error.message : undefined, queue_position: j.queue_position });
      } else out.push({ job_id: id, error: (r.body && r.body.error) ? r.body.error.message : ('HTTP ' + r.status) });
    }
    const done = out.filter((x) => x.status === 'succeeded').length;
    const failed = out.filter((x) => x.status === 'failed').length;
    return { content: [{ type: 'text', text: done + ' ready, ' + failed + ' failed, ' + (out.length - done - failed) + ' still running.\n\n' + JSON.stringify({ jobs: out }, null, 2) }] };
  });

  server.registerTool('account', {
    title: 'Account',
    description: 'Show the RoyalTechno balance and limits for the configured key. Use to confirm the key works.',
    inputSchema: {},
  }, async () => {
    needKey();
    const r = await rtGet(key, '/v1/account');
    if (r.status !== 200) throw new Error((r.body && r.body.error) ? r.body.error.message : ('HTTP ' + r.status));
    return { content: [{ type: 'text', text: JSON.stringify(r.body, null, 2) }] };
  });

  return server;
}

const app = express();
app.use(express.json({ limit: '2mb' }));

app.get('/', (req, res) => res.type('text').send('Veo Connector (remote MCP) is running. MCP endpoint: POST /mcp'));
app.get('/health', (req, res) => res.json({ ok: true }));

app.post('/mcp', async (req, res) => {
  try {
    const key = keyFromReq(req);
    const server = makeServer(key);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { try { transport.close(); } catch (e) {} try { server.close(); } catch (e) {} });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (e) {
    if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: String(e && e.message || e) }, id: null });
  }
});
app.get('/mcp', (req, res) => res.status(405).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed (stateless server).' }, id: null }));
app.delete('/mcp', (req, res) => res.status(405).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null }));

const PORT = process.env.PORT || 8787;
app.listen(PORT, () => console.log('Veo Connector listening on port ' + PORT + '  (MCP: POST /mcp)'));

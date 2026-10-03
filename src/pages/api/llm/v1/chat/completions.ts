import type { APIRoute } from 'astro';
import { handleChatCompletions } from '../../../../../lib/llm-proxy';

// Custom LLM de ElevenLabs: POST /api/llm/v1/chat/completions (la puerta de gate/gate.js deja pasar /api/llm/*).
export const prerender = false;
export const POST: APIRoute = ({ request }) => handleChatCompletions(request);

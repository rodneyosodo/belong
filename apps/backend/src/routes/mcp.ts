/* eslint-disable no-console */
import { Elysia } from 'elysia';

import { frontendUrl } from '../lib/auth';
import { buildBook, DEFAULT_BOOK_OPTIONS, type BookOptions } from '../lib/book';
import { dateKey } from '../lib/dates';
import { findDuplicates } from '../lib/duplicates';
import { Family, nameOf } from '../lib/family';
import { findMatch, parseGedcom, toGedcom, type ParsedPerson } from '../lib/gedcom';
import type { Memory, Person, Place, Relationship, Source, Tree, TreeField } from '../lib/types';

type Json = Record<string, any>;
type Dispatch = (request: Request) => Promise<Response>;
type ToolContext = { request: Request; dispatch: Dispatch; toolName?: string };
type ToolHandler = (args: Json, ctx: ToolContext) => Promise<unknown> | unknown;
type ToolDef = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  handler: ToolHandler;
};

class ToolError extends Error {}
class RpcError extends Error {
  constructor(
    public code: number,
    message: string,
  ) {
    super(message);
  }
}

const SERVER_INFO = { name: 'belong', version: '0.2.0' };
const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const jsonType = (value: unknown) => {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
};

/** Small JSON-Schema check for the schema subset used by the MCP tools. */
const validateSchema = (schema: unknown, value: unknown, path: string): string | null => {
  if (!isObject(schema)) return null;
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const actual = jsonType(value);
    const matches = types.some((type) =>
      type === 'integer' ? typeof value === 'number' && Number.isInteger(value) : type === actual,
    );
    if (!matches) return `${path} must be ${types.join(' or ')}`;
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    return `${path} must be one of: ${schema.enum.join(', ')}`;
  }
  if (Array.isArray(value) && isObject(schema.items)) {
    for (const [index, item] of value.entries()) {
      const issue = validateSchema(schema.items, item, `${path}[${index}]`);
      if (issue) return issue;
    }
  }
  if (isObject(value)) {
    const properties = isObject(schema.properties) ? schema.properties : {};
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (!(key in value)) return `${path}.${key} is required`;
      }
    }
    for (const [key, child] of Object.entries(value)) {
      if (key in properties) {
        const issue = validateSchema(properties[key], child, `${path}.${key}`);
        if (issue) return issue;
      } else if (schema.additionalProperties === false) {
        return `${path}.${key} is not allowed`;
      } else if (isObject(schema.additionalProperties)) {
        const issue = validateSchema(schema.additionalProperties, child, `${path}.${key}`);
        if (issue) return issue;
      }
    }
  }
  return null;
};

const tool = (
  name: string,
  description: string,
  inputSchema: Record<string, unknown>,
  handler: ToolHandler,
): ToolDef => ({ name, description, inputSchema, handler });

const needString = (args: Json, key: string): string => {
  const value = args[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ToolError(`Missing required string argument: ${key}`);
  }
  return value;
};

const optionalString = (args: Json, key: string): string | undefined =>
  typeof args[key] === 'string' ? args[key] : undefined;

const optionalBool = (args: Json, key: string): boolean | undefined =>
  typeof args[key] === 'boolean' ? args[key] : undefined;

const pick = (args: Json, keys: string[]) => {
  const out: Json = {};
  for (const key of keys) if (args[key] !== undefined) out[key] = args[key];
  return out;
};

const requireObject = (args: Json, key: string): Json => {
  const value = args[key];
  if (!isObject(value)) throw new ToolError(`Missing required object argument: ${key}`);
  return value;
};

const fileFromArgs = (
  args: Json,
  defaultName: string,
  defaultMime = 'application/octet-stream',
) => {
  let bytes: Buffer;
  let mime = optionalString(args, 'mime') ?? defaultMime;
  let name = optionalString(args, 'filename') ?? optionalString(args, 'name') ?? defaultName;
  if (typeof args.data_url === 'string') {
    const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(args.data_url);
    if (!match) throw new ToolError('data_url is not a valid data URL');
    mime = match[1] || mime;
    bytes = match[2] ? Buffer.from(match[3], 'base64') : Buffer.from(decodeURIComponent(match[3]));
  } else if (typeof args.data_base64 === 'string') {
    bytes = Buffer.from(args.data_base64, 'base64');
  } else {
    throw new ToolError('Provide data_base64 or data_url');
  }
  if (bytes.length === 0) throw new ToolError('The file is empty');
  return new File([new Uint8Array(bytes)], name, { type: mime });
};

const apiCall = async (
  ctx: ToolContext,
  method: string,
  path: string,
  body?: unknown,
  opts: { raw?: boolean } = {},
): Promise<{ data: any; headers: Headers; status: number }> => {
  const headers = new Headers();
  for (const name of [
    'authorization',
    'cookie',
    'x-api-key',
    'user-agent',
    'origin',
    'x-forwarded-for',
    'x-real-ip',
    'forwarded',
  ]) {
    const value = ctx.request.headers.get(name);
    if (value) headers.set(name, value);
  }
  headers.set('x-belong-client', 'mcp');
  if (ctx.toolName) headers.set('x-belong-tool', ctx.toolName);
  let requestBody: BodyInit | undefined;
  if (body instanceof FormData) requestBody = body;
  else if (body !== undefined) {
    headers.set('content-type', 'application/json');
    requestBody = JSON.stringify(body);
  }
  const response = await ctx.dispatch(
    new Request(`http://localhost${path}`, { method, headers, body: requestBody }),
  );
  if (opts.raw) {
    if (!response.ok) {
      const text = await response.text();
      let message = text;
      try {
        const parsed = JSON.parse(text);
        message = parsed.error ?? parsed.message ?? text;
      } catch {
        // Keep the raw message.
      }
      throw new ToolError(message || `Request failed with status ${response.status}`);
    }
    return { data: null, headers: response.headers, status: response.status };
  }
  const text = await response.text();
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!response.ok) {
    const message =
      (isObject(data) && (data.error || data.message)) ||
      (typeof data === 'string' && data) ||
      `Request failed with status ${response.status}`;
    throw new ToolError(String(message));
  }
  return { data, headers: response.headers, status: response.status };
};

const apiData = <T = any>(ctx: ToolContext, method: string, path: string, body?: unknown) =>
  apiCall(ctx, method, path, body).then((result) => result.data as T);

const enc = (value: string) => {
  if (!value || value === '.' || value === '..' || value.includes('/') || value.includes('\\')) {
    throw new ToolError('Invalid id or token');
  }
  return encodeURIComponent(value);
};

const treePath = (treeId: string, suffix = '') => `/api/trees/${enc(treeId)}${suffix}`;

const treeData = async (
  ctx: ToolContext,
  treeId: string,
): Promise<{
  tree: Tree;
  persons: Person[];
  relationships: Relationship[];
  memories: Memory[];
  places: Place[];
  media: any[];
  fields: TreeField[];
  sources: Source[];
  layout: Json;
}> => {
  const [tree, persons, relationships, memories, places, media, fields, sources, layout] =
    await Promise.all([
      apiData<Tree>(ctx, 'GET', treePath(treeId, '?stats=0')),
      apiData<Person[]>(ctx, 'GET', treePath(treeId, '/persons')),
      apiData<Relationship[]>(ctx, 'GET', treePath(treeId, '/relationships')),
      apiData<Memory[]>(ctx, 'GET', treePath(treeId, '/memories')),
      apiData<Place[]>(ctx, 'GET', treePath(treeId, '/places')),
      apiData<any[]>(ctx, 'GET', treePath(treeId, '/media')),
      apiData<TreeField[]>(ctx, 'GET', treePath(treeId, '/fields')),
      apiData<Source[]>(ctx, 'GET', treePath(treeId, '/sources')),
      apiData<Json>(ctx, 'GET', treePath(treeId, '/layout')),
    ]);
  return { tree, persons, relationships, memories, places, media, fields, sources, layout };
};

const authResult = (result: { data: any; headers: Headers }) => ({
  user: result.data?.user ?? result.data ?? null,
  token: result.headers.get('set-auth-token') ?? result.data?.token ?? null,
  note: 'Send Authorization: Bearer <token> on subsequent MCP requests to act as this user.',
});

const matchImported = (parsed: ParsedPerson[], existing: Person[]) => {
  const used = new Set<string>();
  const matches = new Map<number, Person>();
  parsed.forEach((person, index) => {
    const match = findMatch(person, existing);
    if (match && !used.has(match.id)) {
      used.add(match.id);
      matches.set(index, match);
    }
  });
  return matches;
};

const parseGedcomForTool = async (args: Json, ctx: ToolContext) => {
  const text = needString(args, 'gedcom');
  const parsed = parseGedcom(text);
  const treeId = optionalString(args, 'tree_id');
  const existing = treeId ? await apiData<Person[]>(ctx, 'GET', treePath(treeId, '/persons')) : [];
  const matches = treeId ? matchImported(parsed.persons, existing) : new Map<number, Person>();
  return {
    parsed,
    treeId,
    persons: parsed.persons.map((person, index) => {
      const match = matches.get(index);
      return {
        index,
        ...person,
        match_existing_id: match?.id ?? null,
        match_existing_name: match ? nameOf(match) : null,
      };
    }),
    relationships: parsed.relationships,
    warnings: parsed.warnings,
  };
};

const timelineFor = (data: Awaited<ReturnType<typeof treeData>>, personId?: string) => {
  const family = new Family(data.persons, data.relationships);
  const entries: {
    key: string;
    date: string;
    title: string;
    kind: string;
    person_ids: string[];
    memory_id?: string;
    relationship_id?: string;
    place_id?: string;
  }[] = [];
  for (const memory of data.memories) {
    entries.push({
      key: memory.id,
      date: memory.date,
      title: memory.title,
      kind: memory.type,
      person_ids: memory.person_ids,
      memory_id: memory.id,
    });
  }
  for (const person of family.persons) {
    if (person.date_of_birth) {
      const place = person.metadata.birth_place ? ` in ${person.metadata.birth_place}` : '';
      entries.push({
        key: `b-${person.id}`,
        date: person.date_of_birth,
        title: `${nameOf(person)} was born${place}`,
        kind: 'birth',
        person_ids: [person.id],
      });
    }
    if (person.date_of_death) {
      const place = person.metadata.death_place ? ` in ${person.metadata.death_place}` : '';
      entries.push({
        key: `d-${person.id}`,
        date: person.date_of_death,
        title: `${nameOf(person)} died${place}`,
        kind: 'death',
        person_ids: [person.id],
      });
    }
  }
  for (const rel of family.relationships) {
    const a = family.byId.get(rel.person_a_id);
    const b = family.byId.get(rel.person_b_id);
    if (rel.type !== 'spouse' || !a || !b) continue;
    if (!rel.metadata.date && !personId) continue;
    const verb = rel.metadata.status === 'partner' ? 'got together' : 'married';
    const place = rel.metadata.place ? ` in ${rel.metadata.place}` : '';
    entries.push({
      key: `m-${rel.id}`,
      date: String(rel.metadata.date ?? ''),
      title: `${nameOf(a)} and ${nameOf(b)} ${verb}${place}`,
      kind: 'marriage',
      person_ids: [a.id, b.id],
      relationship_id: rel.id,
    });
  }
  for (const place of data.places) {
    place.residences.forEach((residence, index) => {
      const person = family.byId.get(residence.person_id);
      if (!person || !residence.from_date) return;
      entries.push({
        key: `r-${place.id}-${index}`,
        date: residence.from_date,
        title: `${nameOf(person)} moved to ${place.name}`,
        kind: 'residence',
        person_ids: [person.id],
        place_id: place.id,
      });
    });
  }
  return entries
    .filter((entry) => !personId || entry.person_ids.includes(personId))
    .toSorted(
      (a, b) => dateKey(a.date).localeCompare(dateKey(b.date)) || a.title.localeCompare(b.title),
    );
};

const treeIdSchema = { type: 'string', description: 'Tree (organization) id' };
const personIdSchema = { type: 'string', description: 'Person id' };
const relationshipIdSchema = { type: 'string', description: 'Relationship id' };
const memoryIdSchema = { type: 'string', description: 'Memory id' };
const placeIdSchema = { type: 'string', description: 'Place id' };
const mediaIdSchema = { type: 'string', description: 'Media id' };
const fieldIdSchema = { type: 'string', description: 'Custom field id' };
const sourceIdSchema = { type: 'string', description: 'Source id' };
const messageIdSchema = { type: 'string', description: 'Chat message id' };
const personFieldsSchema = {
  first_name: { type: 'string' },
  last_name: { type: 'string' },
  gender: { type: 'string', description: 'female, male, other or blank' },
  date_of_birth: { type: 'string', description: 'Free-form date, e.g. 1960-05-14 or May 1960' },
  date_of_death: { type: 'string' },
  bio: { type: 'string' },
  avatar_url: { type: 'string', description: 'Image URL or /api/media/<id>' },
  is_deceased: { type: 'boolean' },
  metadata: {
    type: 'object',
    additionalProperties: true,
    description:
      'Built-in details (notes, middle_name, clan, aliases, maiden_name, nickname, birth_place, death_place, occupation, education, nationality, religion, contact, species, owner_id) and custom field values',
  },
};
const relationshipFieldsSchema = {
  person_a_id: { type: 'string' },
  person_b_id: { type: 'string' },
  type: {
    type: 'string',
    description:
      'parent, child, adopted, adopted-parent, step-parent, step-child, spouse, sibling or half-sibling. For lineage, person_a is the parent and person_b the child.',
  },
  metadata: {
    type: 'object',
    additionalProperties: true,
    description: 'For spouse: status, date, place',
  },
};
const residenceSchema = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      person_id: { type: 'string' },
      from_date: { type: 'string' },
      to_date: { type: 'string' },
    },
    required: ['person_id'],
  },
};
const fileArgsSchema = {
  filename: { type: 'string' },
  mime: { type: 'string' },
  data_base64: { type: 'string', description: 'Base64-encoded file bytes' },
  data_url: { type: 'string', description: 'A data: URL with base64 or URL-encoded bytes' },
};

const tools: ToolDef[] = [
  // Authentication and profile
  tool(
    'auth_sign_up',
    'Create an email/password account and return a bearer token for later MCP requests.',
    {
      type: 'object',
      properties: {
        email: { type: 'string' },
        password: { type: 'string' },
        name: { type: 'string' },
      },
      required: ['email', 'password', 'name'],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const result = await apiCall(ctx, 'POST', '/api/auth/sign-up/email', {
        email: needString(args, 'email'),
        password: needString(args, 'password'),
        name: needString(args, 'name'),
      });
      return authResult(result);
    },
  ),
  tool(
    'auth_sign_in',
    'Sign in with email and password and return a bearer token for later MCP requests.',
    {
      type: 'object',
      properties: { email: { type: 'string' }, password: { type: 'string' } },
      required: ['email', 'password'],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const result = await apiCall(ctx, 'POST', '/api/auth/sign-in/email', {
        email: needString(args, 'email'),
        password: needString(args, 'password'),
      });
      return authResult(result);
    },
  ),
  tool(
    'auth_guest',
    'Start a guest (anonymous) session and return a bearer token. Guests can create and edit their own trees.',
    { type: 'object', properties: {}, additionalProperties: false },
    async (_args, ctx) => {
      const result = await apiCall(ctx, 'POST', '/api/auth/sign-in/anonymous', {});
      return authResult(result);
    },
  ),
  tool(
    'auth_sign_out',
    'Sign out the current session.',
    { type: 'object', properties: {}, additionalProperties: false },
    async (_args, ctx) => apiData(ctx, 'POST', '/api/auth/sign-out', {}),
  ),
  tool(
    'auth_session',
    'Get the currently authenticated user and session, or null when signed out.',
    { type: 'object', properties: {}, additionalProperties: false },
    async (_args, ctx) => apiData(ctx, 'GET', '/api/auth/get-session'),
  ),
  tool(
    'auth_update_profile',
    'Update the current user display name and/or avatar URL.',
    {
      type: 'object',
      properties: {
        name: { type: 'string' },
        image: { type: 'string', description: 'Avatar URL or data: URL' },
      },
      additionalProperties: false,
    },
    async (args, ctx) => {
      const body = pick(args, ['name', 'image']);
      if (Object.keys(body).length === 0) throw new ToolError('Provide name and/or image');
      await apiData(ctx, 'POST', '/api/auth/update-user', body);
      return apiData(ctx, 'GET', '/api/auth/get-session');
    },
  ),
  tool(
    'auth_upload_avatar',
    'Upload an avatar image for the current user (image up to 5 MB; supported images are resized and converted to WebP when processing succeeds).',
    {
      type: 'object',
      properties: { ...fileArgsSchema },
      required: [],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const form = new FormData();
      form.append('file', fileFromArgs(args, 'avatar.png', 'image/png'));
      await apiData(ctx, 'POST', '/api/upload/avatar', form);
      return apiData(ctx, 'GET', '/api/auth/get-session');
    },
  ),
  tool(
    'auth_change_password',
    'Change the current user password.',
    {
      type: 'object',
      properties: {
        current_password: { type: 'string' },
        new_password: { type: 'string' },
        revoke_other_sessions: { type: 'boolean' },
      },
      required: ['current_password', 'new_password'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(ctx, 'POST', '/api/auth/change-password', {
        currentPassword: needString(args, 'current_password'),
        newPassword: needString(args, 'new_password'),
        revokeOtherSessions: optionalBool(args, 'revoke_other_sessions') ?? false,
      }),
  ),
  tool(
    'auth_request_password_reset',
    'Send a password reset email for an account.',
    {
      type: 'object',
      properties: { email: { type: 'string' }, redirect_to: { type: 'string' } },
      required: ['email'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(ctx, 'POST', '/api/auth/request-password-reset', {
        email: needString(args, 'email'),
        redirectTo: optionalString(args, 'redirect_to') ?? `${frontendUrl}/reset-password`,
      }),
  ),
  tool(
    'auth_reset_password',
    'Set a new password using a reset token from the password reset email.',
    {
      type: 'object',
      properties: { token: { type: 'string' }, new_password: { type: 'string' } },
      required: ['token', 'new_password'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(ctx, 'POST', '/api/auth/reset-password', {
        token: needString(args, 'token'),
        newPassword: needString(args, 'new_password'),
      }),
  ),

  // API keys for long-lived MCP authentication
  tool(
    'api_key_create',
    'Create a long-lived, revocable API key for the current user. The full key is only returned once; store it securely and send it as Authorization: Bearer <key> (or x-api-key).',
    {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Label for the key, e.g. Opencode MCP' },
        expires_in_days: {
          type: 'number',
          description: 'Days until expiry (1-365, default 90)',
        },
        metadata: { type: 'object', additionalProperties: true },
      },
      required: ['name'],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const days = typeof args.expires_in_days === 'number' ? args.expires_in_days : undefined;
      const body: Json = {
        name: needString(args, 'name'),
        ...(days !== undefined ? { expiresIn: Math.round(days * 86_400) } : {}),
        ...(isObject(args.metadata) ? { metadata: args.metadata } : {}),
      };
      const result = await apiData(ctx, 'POST', '/api/auth/api-key/create', body);
      return {
        ...result,
        note: 'Save this key now; it cannot be shown again. Revoke it with api_key_delete.',
      };
    },
  ),
  tool(
    'api_key_list',
    'List API keys owned by the current user (prefixes and metadata only; full keys are never returned).',
    { type: 'object', properties: {}, additionalProperties: false },
    async (_args, ctx) => apiData(ctx, 'GET', '/api/auth/api-key/list'),
  ),
  tool(
    'api_key_update',
    'Rename, enable/disable, change expiry or metadata of an API key owned by the current user.',
    {
      type: 'object',
      properties: {
        key_id: { type: 'string' },
        name: { type: 'string' },
        enabled: { type: 'boolean' },
        expires_in_days: {
          type: ['number', 'null'],
          description: 'Days until expiry (1-365), or null for no expiry',
        },
        metadata: { type: 'object', additionalProperties: true },
      },
      required: ['key_id'],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const body: Json = { keyId: needString(args, 'key_id') };
      if (args.name !== undefined) body.name = args.name;
      if (args.enabled !== undefined) body.enabled = args.enabled;
      if (args.expires_in_days === null) body.expiresIn = null;
      else if (typeof args.expires_in_days === 'number')
        body.expiresIn = Math.round(args.expires_in_days * 86_400);
      if (args.metadata !== undefined) body.metadata = args.metadata;
      return apiData(ctx, 'POST', '/api/auth/api-key/update', body);
    },
  ),
  tool(
    'api_key_delete',
    'Revoke and delete an API key owned by the current user.',
    {
      type: 'object',
      properties: { key_id: { type: 'string' } },
      required: ['key_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(ctx, 'POST', '/api/auth/api-key/delete', {
        keyId: needString(args, 'key_id'),
      }),
  ),

  // Trees and layout
  tool(
    'trees_list',
    'List family trees owned by and shared with the current user, with basic stats.',
    {
      type: 'object',
      properties: {
        stats: { type: 'boolean', description: 'Include person counts (default true)' },
      },
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(ctx, 'GET', `/api/trees${optionalBool(args, 'stats') === false ? '?stats=0' : ''}`),
  ),
  tool(
    'tree_get',
    'Get one tree by id.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema, stats: { type: 'boolean' } },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'GET',
        treePath(
          needString(args, 'tree_id'),
          optionalBool(args, 'stats') === false ? '?stats=0' : '',
        ),
      ),
  ),
  tool(
    'tree_create',
    'Create a new empty family tree owned by the current user.',
    {
      type: 'object',
      properties: {
        name: { type: 'string' },
        description: { type: 'string' },
      },
      required: ['name'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(ctx, 'POST', '/api/trees', {
        name: needString(args, 'name'),
        ...(args.description !== undefined ? { description: args.description } : {}),
      }),
  ),
  tool(
    'tree_update',
    'Update a tree name, description, cover image or public visibility.',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        name: { type: 'string' },
        description: { type: 'string' },
        cover_image: { type: 'string' },
        is_public: { type: 'boolean' },
      },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const body = pick(args, ['name', 'description', 'cover_image', 'is_public']);
      if (Object.keys(body).length === 0)
        throw new ToolError('Provide at least one field to update');
      return apiData(ctx, 'PUT', treePath(needString(args, 'tree_id')), body);
    },
  ),
  tool(
    'tree_delete',
    'Permanently delete a tree and all of its data.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => apiData(ctx, 'DELETE', treePath(needString(args, 'tree_id'))),
  ),
  tool(
    'tree_upload_cover',
    'Upload a cover image for a tree (image up to 5 MB; supported images are resized and converted to WebP when processing succeeds).',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema, ...fileArgsSchema },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const form = new FormData();
      form.append('file', fileFromArgs(args, 'cover.png', 'image/png'));
      form.append('treeId', needString(args, 'tree_id'));
      return apiData(ctx, 'POST', '/api/upload/cover', form);
    },
  ),
  tool(
    'tree_get_data',
    'Get the complete tree view in one call: tree, people, relationships, memories, places, media, custom fields, sources and layout.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => treeData(ctx, needString(args, 'tree_id')),
  ),
  tool(
    'tree_get_layout',
    'Get the saved tree layout mode and positions.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => apiData(ctx, 'GET', treePath(needString(args, 'tree_id'), '/layout')),
  ),
  tool(
    'tree_set_layout',
    'Save the tree layout mode (TB, LR or FREE) and optional node positions.',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        layout_mode: { type: 'string', enum: ['TB', 'LR', 'FREE'] },
        node_positions: {
          type: 'object',
          additionalProperties: true,
          description: 'Map of person id to { x, y }',
        },
      },
      required: ['tree_id', 'layout_mode'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(ctx, 'PUT', treePath(needString(args, 'tree_id'), '/layout'), {
        layout_mode: needString(args, 'layout_mode'),
        node_positions: isObject(args.node_positions) ? args.node_positions : {},
      }),
  ),
  tool(
    'tree_share_links',
    'Build the shareable view-only link and embed code for a tree.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema, base_url: { type: 'string' } },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const treeId = needString(args, 'tree_id');
      const tree = await apiData<Tree>(ctx, 'GET', treePath(treeId, '?stats=0'));
      const base = (optionalString(args, 'base_url') ?? frontendUrl).replace(/\/$/, '');
      const url = `${base}/tree/${treeId}`;
      return {
        tree_id: treeId,
        is_public: tree.is_public,
        url,
        embed: `<iframe src="${url}" width="800" height="600" style="border:1px solid #DAD6C9;border-radius:8px" title="Family tree"></iframe>`,
        note: tree.is_public
          ? 'Anyone with the link can view this tree.'
          : 'This tree is private. Set is_public=true with tree_update to let anyone with the link view it.',
      };
    },
  ),

  // GEDCOM and backups
  tool(
    'tree_export_gedcom',
    'Export a tree as GEDCOM text (version 7.0 or 5.5.1), including names, facts, relationships and sources.',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        version: { type: 'string', enum: ['7.0', '5.5.1'], description: 'Default 7.0' },
      },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const treeId = needString(args, 'tree_id');
      const version = optionalString(args, 'version') === '5.5.1' ? '5.5.1' : '7.0';
      const [persons, relationships, sources] = await Promise.all([
        apiData<Person[]>(ctx, 'GET', treePath(treeId, '/persons')),
        apiData<Relationship[]>(ctx, 'GET', treePath(treeId, '/relationships')),
        apiData<Source[]>(ctx, 'GET', treePath(treeId, '/sources')),
      ]);
      return toGedcom(persons, relationships, version, sources);
    },
  ),
  tool(
    'tree_parse_gedcom',
    'Parse GEDCOM text without importing it, returning people, relationships, warnings and optional matches against an existing tree.',
    {
      type: 'object',
      properties: {
        gedcom: { type: 'string' },
        tree_id: treeIdSchema,
      },
      required: ['gedcom'],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const result = await parseGedcomForTool(args, ctx);
      return {
        tree_id: result.treeId ?? null,
        warnings: result.warnings,
        person_count: result.persons.length,
        relationship_count: result.relationships.length,
        persons: result.persons,
        relationships: result.relationships,
      };
    },
  ),
  tool(
    'tree_import_gedcom',
    'Import GEDCOM text into a tree, optionally matching people already on the tree. Creates a new tree when tree_id is omitted.',
    {
      type: 'object',
      properties: {
        gedcom: { type: 'string' },
        tree_id: treeIdSchema,
        name: { type: 'string', description: 'Name for a new tree when tree_id is omitted' },
        description: { type: 'string' },
        match_existing: {
          type: 'boolean',
          description: 'Merge names that match an existing person (default true)',
        },
        dry_run: { type: 'boolean', description: 'Parse and match without writing' },
      },
      required: ['gedcom'],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const text = needString(args, 'gedcom');
      const parsed = parseGedcom(text);
      const dryRun = optionalBool(args, 'dry_run') === true;
      const matchExisting = optionalBool(args, 'match_existing') !== false;
      let treeId = optionalString(args, 'tree_id');

      const existing = treeId
        ? await apiData<Person[]>(ctx, 'GET', treePath(treeId, '/persons'))
        : [];
      const matches = matchExisting ? matchImported(parsed.persons, existing) : new Map();

      if (dryRun) {
        return {
          dry_run: true,
          tree_id: treeId ?? null,
          parsed_person_count: parsed.persons.length,
          matched_existing_count: matches.size,
          warnings: parsed.warnings,
          matches: [...matches.entries()].map(([index, person]) => ({
            index,
            imported_name: nameOf(parsed.persons[index]),
            existing_id: person.id,
            existing_name: nameOf(person),
          })),
        };
      }

      let createdTree = false;
      if (!treeId) {
        const tree = await apiData<Tree>(ctx, 'POST', '/api/trees', {
          name: optionalString(args, 'name') ?? 'Imported tree',
          description: optionalString(args, 'description') ?? '',
        });
        treeId = tree.id;
        createdTree = true;
      }

      const persons = parsed.persons.map((person, index) => ({
        ...person,
        ...(matches.has(index) ? { existing_id: matches.get(index)!.id } : {}),
      }));
      const result = await apiData(ctx, 'POST', treePath(treeId, '/import'), {
        persons,
        relationships: parsed.relationships,
      });
      return {
        ...result,
        tree_id: treeId,
        created_tree: createdTree,
        parsed_person_count: parsed.persons.length,
        matched_existing_count: matches.size,
        warnings: parsed.warnings,
      };
    },
  ),
  tool(
    'tree_undo_import',
    'Undo a GEDCOM import, removing the people, relationships and sources it added.',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        import_id: { type: 'string' },
      },
      required: ['tree_id', 'import_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'DELETE',
        treePath(needString(args, 'tree_id'), `/imports/${enc(needString(args, 'import_id'))}`),
      ),
  ),
  tool(
    'tree_export_backup',
    'Download the complete Belong backup JSON for a tree, including photos and layout.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => apiData(ctx, 'GET', treePath(needString(args, 'tree_id'), '/backup')),
  ),
  tool(
    'tree_restore_backup',
    'Restore a Belong backup JSON (object or JSON text) as a new tree owned by the current user.',
    {
      type: 'object',
      properties: {
        backup: { type: 'object', additionalProperties: true },
        backup_json: { type: 'string' },
      },
      additionalProperties: false,
    },
    async (args, ctx) => {
      let backup: any = args.backup;
      if (typeof args.backup_json === 'string') {
        try {
          backup = JSON.parse(args.backup_json);
        } catch {
          throw new ToolError('backup_json is not valid JSON');
        }
      }
      if (!isObject(backup)) throw new ToolError('Provide backup or backup_json');
      return apiData(ctx, 'POST', '/api/trees/restore', backup);
    },
  ),
  tool(
    'tree_family_book_data',
    'Build the family book model (chapters, details, stories, sources, places) used by the printable family history book.',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        photos: { type: 'boolean' },
        details: { type: 'boolean' },
        stories: { type: 'boolean' },
        sources: { type: 'boolean' },
        places: { type: 'boolean' },
      },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const data = await treeData(ctx, needString(args, 'tree_id'));
      const options: BookOptions = {
        ...DEFAULT_BOOK_OPTIONS,
        ...pick(args, ['photos', 'details', 'stories', 'sources', 'places']),
      };
      const model = buildBook(
        {
          tree: data.tree,
          family: new Family(data.persons, data.relationships),
          memories: data.memories,
          places: data.places,
          sources: data.sources,
          fields: data.fields,
        },
        options,
      );
      return { ...model, generatedAt: model.generatedAt.toISOString() };
    },
  ),
  tool(
    'tree_timeline',
    'Get the chronological timeline of memories, births, deaths, marriages and moves, optionally for one person.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema, person_id: personIdSchema },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const data = await treeData(ctx, needString(args, 'tree_id'));
      return timelineFor(data, optionalString(args, 'person_id'));
    },
  ),

  tool(
    'tree_revisions',
    'List saved versions (revisions) of a tree, newest first, with who made each change (including API key used).',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        query: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        offset: { type: 'integer', minimum: 0 },
      },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const params = new URLSearchParams();
      const q = optionalString(args, 'query');
      if (q) params.set('q', q);
      if (typeof args.limit === 'number') params.set('limit', String(args.limit));
      if (typeof args.offset === 'number') params.set('offset', String(args.offset));
      const query = params.toString() ? `?${params}` : '';
      return apiData(ctx, 'GET', treePath(needString(args, 'tree_id'), `/revisions${query}`));
    },
  ),
  tool(
    'tree_revision_get',
    'Get one saved tree version including its full snapshot for inspection or diffing.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema, revision_id: { type: 'string' } },
      required: ['tree_id', 'revision_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'GET',
        treePath(needString(args, 'tree_id'), `/revisions/${enc(needString(args, 'revision_id'))}`),
      ),
  ),
  tool(
    'tree_revision_restore',
    'Restore a tree to an earlier saved version. The restore itself is recorded as a new version and audit entry.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema, revision_id: { type: 'string' } },
      required: ['tree_id', 'revision_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'POST',
        treePath(
          needString(args, 'tree_id'),
          `/revisions/${enc(needString(args, 'revision_id'))}/restore`,
        ),
        {},
      ),
  ),
  tool(
    'tree_audit_log',
    'List the audit trail for a tree: every action, who did it, which API key and client (web/MCP/API) was used, and what changed.',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        action: { type: 'string' },
        query: { type: 'string' },
        entity_type: { type: 'string' },
        entity_id: { type: 'string' },
        client: { type: 'string', enum: ['web', 'mcp', 'api', 'cli'] },
        api_key_id: { type: 'string' },
        actor_user_id: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        offset: { type: 'integer', minimum: 0 },
      },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const params = new URLSearchParams();
      const search = optionalString(args, 'query');
      if (search) params.set('q', search);
      for (const key of [
        'action',
        'entity_type',
        'entity_id',
        'client',
        'api_key_id',
        'actor_user_id',
      ]) {
        const value = optionalString(args, key);
        if (value) params.set(key, value);
      }
      if (typeof args.limit === 'number') params.set('limit', String(args.limit));
      if (typeof args.offset === 'number') params.set('offset', String(args.offset));
      const query = params.toString() ? `?${params}` : '';
      return apiData(ctx, 'GET', treePath(needString(args, 'tree_id'), `/audit${query}`));
    },
  ),

  // People
  tool(
    'persons_list',
    'List people on a tree, optionally filtered by a search query over names, aliases and notes.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema, query: { type: 'string' } },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const persons = await apiData<Person[]>(
        ctx,
        'GET',
        treePath(needString(args, 'tree_id'), '/persons'),
      );
      const query = optionalString(args, 'query')?.trim().toLowerCase();
      if (!query) return persons;
      return persons.filter((p) =>
        [
          p.first_name,
          p.last_name,
          p.metadata.middle_name,
          p.metadata.nickname,
          p.metadata.aliases,
          p.metadata.notes,
          p.bio,
        ]
          .map((v) => String(v ?? '').toLowerCase())
          .some((v) => v.includes(query)),
      );
    },
  ),
  tool(
    'person_get',
    'Get one person by id.',
    {
      type: 'object',
      properties: { person_id: personIdSchema },
      required: ['person_id'],
      additionalProperties: false,
    },
    async (args, ctx) => apiData(ctx, 'GET', `/api/persons/${enc(needString(args, 'person_id'))}`),
  ),
  tool(
    'person_create',
    'Add a person to a tree, optionally with their relationships to existing people in the same call.',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        id: { type: 'string', description: 'Optional UUID chosen by the client' },
        ...personFieldsSchema,
        relationships: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              ...relationshipFieldsSchema,
            },
            required: ['person_a_id', 'person_b_id', 'type'],
          },
          description: 'Connections involving the new person; one side is the new id',
        },
      },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const body = pick(args, ['id', ...Object.keys(personFieldsSchema), 'relationships']);
      return apiData(ctx, 'POST', treePath(needString(args, 'tree_id'), '/persons'), body);
    },
  ),
  tool(
    'person_update',
    'Update a person fields. Metadata is merged with existing values.',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        person_id: personIdSchema,
        ...personFieldsSchema,
      },
      required: ['tree_id', 'person_id'],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const body = pick(args, Object.keys(personFieldsSchema));
      if (Object.keys(body).length === 0)
        throw new ToolError('Provide at least one field to update');
      return apiData(
        ctx,
        'PUT',
        treePath(needString(args, 'tree_id'), `/persons/${enc(needString(args, 'person_id'))}`),
        body,
      );
    },
  ),
  tool(
    'person_delete',
    'Remove a person from a tree (soft delete; can be restored).',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema, person_id: personIdSchema },
      required: ['tree_id', 'person_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'DELETE',
        treePath(needString(args, 'tree_id'), `/persons/${enc(needString(args, 'person_id'))}`),
      ),
  ),
  tool(
    'person_restore',
    'Restore a previously removed person.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema, person_id: personIdSchema },
      required: ['tree_id', 'person_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'POST',
        treePath(
          needString(args, 'tree_id'),
          `/persons/${enc(needString(args, 'person_id'))}/restore`,
        ),
        {},
      ),
  ),
  tool(
    'person_history',
    'Get the change history for a person.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema, person_id: personIdSchema },
      required: ['tree_id', 'person_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'GET',
        treePath(
          needString(args, 'tree_id'),
          `/persons/${enc(needString(args, 'person_id'))}/history`,
        ),
      ),
  ),
  tool(
    'person_merge',
    'Merge remove_person_id into keep_person_id, keeping relationships, memories, photos and sources. Undoable with merge_undo.',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        keep_person_id: personIdSchema,
        remove_person_id: personIdSchema,
        person: {
          type: 'object',
          additionalProperties: true,
          description: 'Fields to set on the kept person while merging',
        },
      },
      required: ['tree_id', 'keep_person_id', 'remove_person_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'POST',
        treePath(
          needString(args, 'tree_id'),
          `/persons/${enc(needString(args, 'keep_person_id'))}/merge`,
        ),
        {
          remove_id: needString(args, 'remove_person_id'),
          person: isObject(args.person) ? args.person : {},
        },
      ),
  ),
  tool(
    'merge_undo',
    'Undo a previous person merge using its merge id.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema, merge_id: { type: 'string' } },
      required: ['tree_id', 'merge_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'DELETE',
        treePath(needString(args, 'tree_id'), `/merges/${enc(needString(args, 'merge_id'))}`),
      ),
  ),
  tool(
    'distinct_list',
    'List pairs of people explicitly marked as different people.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => apiData(ctx, 'GET', treePath(needString(args, 'tree_id'), '/distinct')),
  ),
  tool(
    'distinct_mark',
    'Mark two people as different people so duplicate detection stops suggesting them.',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        person_a_id: personIdSchema,
        person_b_id: personIdSchema,
      },
      required: ['tree_id', 'person_a_id', 'person_b_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(ctx, 'POST', treePath(needString(args, 'tree_id'), '/distinct'), {
        person_a_id: needString(args, 'person_a_id'),
        person_b_id: needString(args, 'person_b_id'),
      }),
  ),
  tool(
    'duplicates_find',
    'Find likely duplicate people on a tree using the same matching rules as the UI, optionally only for one person.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema, person_id: personIdSchema },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const treeId = needString(args, 'tree_id');
      const [persons, relationships, distinctRows] = await Promise.all([
        apiData<Person[]>(ctx, 'GET', treePath(treeId, '/persons')),
        apiData<Relationship[]>(ctx, 'GET', treePath(treeId, '/relationships')),
        apiData<{ person_a_id: string; person_b_id: string }[]>(
          ctx,
          'GET',
          treePath(treeId, '/distinct'),
        ),
      ]);
      const distinct = new Set(
        distinctRows.map((r) =>
          r.person_a_id < r.person_b_id
            ? `${r.person_a_id} ${r.person_b_id}`
            : `${r.person_b_id} ${r.person_a_id}`,
        ),
      );
      const family = new Family(persons, relationships);
      const personId = optionalString(args, 'person_id');
      return findDuplicates(family, distinct)
        .filter((d) => !personId || d.a.id === personId || d.b.id === personId)
        .map((d) => ({
          person_a_id: d.a.id,
          person_b_id: d.b.id,
          person_a_name: nameOf(d.a),
          person_b_name: nameOf(d.b),
          reasons: d.reasons,
          score: d.score,
        }));
    },
  ),

  // Relationships
  tool(
    'relationships_list',
    'List all relationships on a tree.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(ctx, 'GET', treePath(needString(args, 'tree_id'), '/relationships')),
  ),
  tool(
    'relationship_create',
    'Connect two people (parent/child, adopted, step, spouse, sibling or half-sibling) with optional metadata.',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        id: { type: 'string' },
        ...relationshipFieldsSchema,
      },
      required: ['tree_id', 'person_a_id', 'person_b_id', 'type'],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const body = pick(args, ['id', ...Object.keys(relationshipFieldsSchema)]);
      return apiData(ctx, 'POST', treePath(needString(args, 'tree_id'), '/relationships'), body);
    },
  ),
  tool(
    'relationship_update',
    'Update a relationship metadata (for example spouse status, date or place).',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        relationship_id: relationshipIdSchema,
        metadata: { type: 'object', additionalProperties: true },
      },
      required: ['tree_id', 'relationship_id', 'metadata'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'PUT',
        treePath(
          needString(args, 'tree_id'),
          `/relationships/${enc(needString(args, 'relationship_id'))}`,
        ),
        { metadata: requireObject(args, 'metadata') },
      ),
  ),
  tool(
    'relationship_delete',
    'Remove a connection between two people (soft delete; can be restored).',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema, relationship_id: relationshipIdSchema },
      required: ['tree_id', 'relationship_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'DELETE',
        treePath(
          needString(args, 'tree_id'),
          `/relationships/${enc(needString(args, 'relationship_id'))}`,
        ),
      ),
  ),
  tool(
    'relationship_restore',
    'Restore a previously removed connection.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema, relationship_id: relationshipIdSchema },
      required: ['tree_id', 'relationship_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'POST',
        treePath(
          needString(args, 'tree_id'),
          `/relationships/${enc(needString(args, 'relationship_id'))}/restore`,
        ),
        {},
      ),
  ),
  tool(
    'relationship_kind_set',
    'Change a lineage connection kind (for example birth parent to step-parent) by replacing it safely.',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        relationship_id: relationshipIdSchema,
        type: { type: 'string' },
      },
      required: ['tree_id', 'relationship_id', 'type'],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const treeId = needString(args, 'tree_id');
      const relationshipId = needString(args, 'relationship_id');
      const type = needString(args, 'type');
      const rows = await apiData<Relationship[]>(ctx, 'GET', treePath(treeId, '/relationships'));
      const current = rows.find((r) => r.id === relationshipId);
      if (!current) throw new ToolError('Relationship not found');
      if (current.type === type) return current;
      await apiData(ctx, 'DELETE', treePath(treeId, `/relationships/${enc(relationshipId)}`));
      try {
        return await apiData<Relationship>(ctx, 'POST', treePath(treeId, '/relationships'), {
          person_a_id: current.person_a_id,
          person_b_id: current.person_b_id,
          type,
          metadata: current.metadata,
        });
      } catch (err) {
        try {
          await apiData(
            ctx,
            'POST',
            treePath(treeId, `/relationships/${enc(relationshipId)}/restore`),
            {},
          );
        } catch (restoreErr) {
          throw new ToolError(
            `Could not create the replacement relationship (${err instanceof Error ? err.message : String(err)}). Restoring relationship ${relationshipId} also failed (${restoreErr instanceof Error ? restoreErr.message : String(restoreErr)}); restore it with relationship_restore.`,
          );
        }
        throw err;
      }
    },
  ),
  tool(
    'relationship_between',
    'Describe how two people on a tree are related, using the same kinship wording as the UI.',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        person_id: personIdSchema,
        other_person_id: personIdSchema,
      },
      required: ['tree_id', 'person_id', 'other_person_id'],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const treeId = needString(args, 'tree_id');
      const personId = needString(args, 'person_id');
      const otherId = needString(args, 'other_person_id');
      const [persons, relationships] = await Promise.all([
        apiData<Person[]>(ctx, 'GET', treePath(treeId, '/persons')),
        apiData<Relationship[]>(ctx, 'GET', treePath(treeId, '/relationships')),
      ]);
      const family = new Family(persons, relationships);
      const person = family.byId.get(personId);
      const other = family.byId.get(otherId);
      if (!person || !other) throw new ToolError('Person not found on this tree');
      const kinship = family.kinship(personId, otherId);
      return {
        person_id: personId,
        other_person_id: otherId,
        person_name: nameOf(person),
        other_name: nameOf(other),
        kinship,
        description: kinship ? `${nameOf(other)} is ${nameOf(person)}'s ${kinship}.` : null,
      };
    },
  ),

  // Memories, places, media, custom fields and sources
  tool(
    'memories_list',
    'List memories and stories on a tree.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => apiData(ctx, 'GET', treePath(needString(args, 'tree_id'), '/memories')),
  ),
  tool(
    'memory_create',
    'Add a memory or story to a tree and attach it to people.',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        title: { type: 'string' },
        type: {
          type: 'string',
          enum: [
            'custom',
            'education',
            'career',
            'residence',
            'military',
            'award',
            'medical',
            'travel',
          ],
        },
        date: { type: 'string' },
        body: { type: 'string' },
        pinned: { type: 'boolean' },
        person_ids: { type: 'array', items: { type: 'string' } },
      },
      required: ['tree_id', 'title'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'POST',
        treePath(needString(args, 'tree_id'), '/memories'),
        pick(args, ['title', 'type', 'date', 'body', 'pinned', 'person_ids']),
      ),
  ),
  tool(
    'memory_update',
    'Update a memory or story (including pinning/unpinning and attached people).',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        memory_id: memoryIdSchema,
        title: { type: 'string' },
        type: { type: 'string' },
        date: { type: 'string' },
        body: { type: 'string' },
        pinned: { type: 'boolean' },
        person_ids: { type: 'array', items: { type: 'string' } },
      },
      required: ['tree_id', 'memory_id'],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const body = pick(args, ['title', 'type', 'date', 'body', 'pinned', 'person_ids']);
      if (Object.keys(body).length === 0)
        throw new ToolError('Provide at least one field to update');
      return apiData(
        ctx,
        'PUT',
        treePath(needString(args, 'tree_id'), `/memories/${enc(needString(args, 'memory_id'))}`),
        body,
      );
    },
  ),
  tool(
    'memory_delete',
    'Delete a memory and its attached photos.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema, memory_id: memoryIdSchema },
      required: ['tree_id', 'memory_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'DELETE',
        treePath(needString(args, 'tree_id'), `/memories/${enc(needString(args, 'memory_id'))}`),
      ),
  ),
  tool(
    'places_list',
    'List family homes and who lived there.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => apiData(ctx, 'GET', treePath(needString(args, 'tree_id'), '/places')),
  ),
  tool(
    'place_create',
    'Add a place/family home with optionally who lived there and when.',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        name: { type: 'string' },
        address: { type: 'string' },
        notes: { type: 'string' },
        residences: residenceSchema,
      },
      required: ['tree_id', 'name'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'POST',
        treePath(needString(args, 'tree_id'), '/places'),
        pick(args, ['name', 'address', 'notes', 'residences']),
      ),
  ),
  tool(
    'place_update',
    'Update a place and replace its list of residents when residences is supplied.',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        place_id: placeIdSchema,
        name: { type: 'string' },
        address: { type: 'string' },
        notes: { type: 'string' },
        residences: residenceSchema,
      },
      required: ['tree_id', 'place_id'],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const body = pick(args, ['name', 'address', 'notes', 'residences']);
      if (Object.keys(body).length === 0)
        throw new ToolError('Provide at least one field to update');
      return apiData(
        ctx,
        'PUT',
        treePath(needString(args, 'tree_id'), `/places/${enc(needString(args, 'place_id'))}`),
        body,
      );
    },
  ),
  tool(
    'place_delete',
    'Delete a place.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema, place_id: placeIdSchema },
      required: ['tree_id', 'place_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'DELETE',
        treePath(needString(args, 'tree_id'), `/places/${enc(needString(args, 'place_id'))}`),
      ),
  ),
  tool(
    'media_list',
    'List media attached to people or memories on a tree.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => apiData(ctx, 'GET', treePath(needString(args, 'tree_id'), '/media')),
  ),
  tool(
    'media_upload',
    'Upload a photo, PDF, text, audio or video file (under 10 MB) to a tree, attaching it to a person or memory. Supported photos are resized and converted to WebP when processing succeeds.',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        person_id: personIdSchema,
        memory_id: memoryIdSchema,
        ...fileArgsSchema,
      },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const form = new FormData();
      form.append('file', fileFromArgs(args, 'upload.bin'));
      if (optionalString(args, 'person_id')) form.append('person_id', args.person_id);
      if (optionalString(args, 'memory_id')) form.append('memory_id', args.memory_id);
      return apiData(ctx, 'POST', treePath(needString(args, 'tree_id'), '/media'), form);
    },
  ),
  tool(
    'media_get',
    'Download a media file as base64 with its mime type (newly uploaded photos are stored as WebP when conversion succeeds; existing files keep their original format).',
    {
      type: 'object',
      properties: { media_id: mediaIdSchema },
      required: ['media_id'],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const mediaId = needString(args, 'media_id');
      const headers = new Headers();
      for (const name of [
        'authorization',
        'cookie',
        'x-api-key',
        'x-forwarded-for',
        'x-real-ip',
        'forwarded',
      ]) {
        const value = ctx.request.headers.get(name);
        if (value) headers.set(name, value);
      }
      const response = await ctx.dispatch(
        new Request(`http://localhost/api/media/${enc(mediaId)}`, { headers }),
      );
      if (!response.ok) {
        const text = await response.text();
        let message = text;
        try {
          const parsed = JSON.parse(text);
          message = parsed.error ?? parsed.message ?? text;
        } catch {
          // Keep the raw message.
        }
        throw new ToolError(message || `Request failed with status ${response.status}`);
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      const contentType = response.headers.get('content-type');
      return {
        media_id: mediaId,
        mime: contentType ?? 'application/octet-stream',
        size: bytes.length,
        data_base64: bytes.toString('base64'),
      };
    },
  ),
  tool(
    'media_delete',
    'Delete a media file.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema, media_id: mediaIdSchema },
      required: ['tree_id', 'media_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'DELETE',
        treePath(needString(args, 'tree_id'), `/media/${enc(needString(args, 'media_id'))}`),
      ),
  ),
  tool(
    'fields_list',
    'List custom fields defined on a tree.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => apiData(ctx, 'GET', treePath(needString(args, 'tree_id'), '/fields')),
  ),
  tool(
    'field_create',
    'Create a custom person detail field on a tree.',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        label: { type: 'string' },
        hint: { type: 'string' },
        key: { type: 'string' },
      },
      required: ['tree_id', 'label'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'POST',
        treePath(needString(args, 'tree_id'), '/fields'),
        pick(args, ['label', 'hint', 'key']),
      ),
  ),
  tool(
    'field_update',
    'Rename or change the hint of a custom field.',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        field_id: fieldIdSchema,
        label: { type: 'string' },
        hint: { type: 'string' },
      },
      required: ['tree_id', 'field_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'PUT',
        treePath(needString(args, 'tree_id'), `/fields/${enc(needString(args, 'field_id'))}`),
        pick(args, ['label', 'hint']),
      ),
  ),
  tool(
    'field_delete',
    'Delete a custom field definition (existing values remain in metadata but are hidden).',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema, field_id: fieldIdSchema },
      required: ['tree_id', 'field_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'DELETE',
        treePath(needString(args, 'tree_id'), `/fields/${enc(needString(args, 'field_id'))}`),
      ),
  ),
  tool(
    'sources_list',
    'List sources cited for people on a tree.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => apiData(ctx, 'GET', treePath(needString(args, 'tree_id'), '/sources')),
  ),
  tool(
    'source_create',
    'Attach a source (book, record, interview or link) to a person.',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        person_id: personIdSchema,
        title: { type: 'string' },
        url: { type: 'string' },
        note: { type: 'string' },
      },
      required: ['tree_id', 'person_id', 'title'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'POST',
        treePath(needString(args, 'tree_id'), '/sources'),
        pick(args, ['person_id', 'title', 'url', 'note']),
      ),
  ),
  tool(
    'source_update',
    'Update a source title, URL or note.',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        source_id: sourceIdSchema,
        title: { type: 'string' },
        url: { type: 'string' },
        note: { type: 'string' },
      },
      required: ['tree_id', 'source_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'PUT',
        treePath(needString(args, 'tree_id'), `/sources/${enc(needString(args, 'source_id'))}`),
        pick(args, ['title', 'url', 'note']),
      ),
  ),
  tool(
    'source_delete',
    'Remove a source.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema, source_id: sourceIdSchema },
      required: ['tree_id', 'source_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'DELETE',
        treePath(needString(args, 'tree_id'), `/sources/${enc(needString(args, 'source_id'))}`),
      ),
  ),

  // Collaboration, members, invitations, links, chat and activity
  tool(
    'tree_members',
    'List people who are members of a tree (used for chat mentions).',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => apiData(ctx, 'GET', treePath(needString(args, 'tree_id'), '/people')),
  ),
  tool(
    'tree_updates',
    'Get the recent activity feed for a tree (who added or changed what).',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => apiData(ctx, 'GET', treePath(needString(args, 'tree_id'), '/updates')),
  ),
  tool(
    'organization_get',
    'Get the full tree organization including members and pending email invitations (owner/editor).',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'GET',
        `/api/auth/organization/get-full-organization?organizationId=${enc(needString(args, 'tree_id'))}`,
      ),
  ),
  tool(
    'organization_invite',
    'Invite someone by email to a tree as admin (can contribute) or member (can only view).',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        email: { type: 'string' },
        role: { type: 'string', enum: ['admin', 'member'] },
      },
      required: ['tree_id', 'email', 'role'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(ctx, 'POST', '/api/auth/organization/invite-member', {
        email: needString(args, 'email'),
        role: needString(args, 'role'),
        organizationId: needString(args, 'tree_id'),
      }),
  ),
  tool(
    'organization_cancel_invitation',
    'Cancel a pending email invitation.',
    {
      type: 'object',
      properties: { invitation_id: { type: 'string' } },
      required: ['invitation_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(ctx, 'POST', '/api/auth/organization/cancel-invitation', {
        invitationId: needString(args, 'invitation_id'),
      }),
  ),
  tool(
    'organization_update_member_role',
    'Change a tree member role between admin (can contribute) and member (can only view).',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        member_id: { type: 'string' },
        role: { type: 'string', enum: ['admin', 'member'] },
      },
      required: ['tree_id', 'member_id', 'role'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(ctx, 'POST', '/api/auth/organization/update-member-role', {
        organizationId: needString(args, 'tree_id'),
        memberId: needString(args, 'member_id'),
        role: needString(args, 'role'),
      }),
  ),
  tool(
    'organization_remove_member',
    'Remove someone from a tree by member id or email.',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        member_id_or_email: { type: 'string' },
      },
      required: ['tree_id', 'member_id_or_email'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(ctx, 'POST', '/api/auth/organization/remove-member', {
        organizationId: needString(args, 'tree_id'),
        memberIdOrEmail: needString(args, 'member_id_or_email'),
      }),
  ),
  tool(
    'invitation_get',
    'Get an email invitation by id.',
    {
      type: 'object',
      properties: { invitation_id: { type: 'string' } },
      required: ['invitation_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'GET',
        `/api/auth/organization/get-invitation?id=${enc(needString(args, 'invitation_id'))}`,
      ),
  ),
  tool(
    'invitation_accept',
    'Accept an email invitation to join a tree.',
    {
      type: 'object',
      properties: { invitation_id: { type: 'string' } },
      required: ['invitation_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(ctx, 'POST', '/api/auth/organization/accept-invitation', {
        invitationId: needString(args, 'invitation_id'),
      }),
  ),
  tool(
    'invitation_reject',
    'Decline an email invitation to join a tree.',
    {
      type: 'object',
      properties: { invitation_id: { type: 'string' } },
      required: ['invitation_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(ctx, 'POST', '/api/auth/organization/reject-invitation', {
        invitationId: needString(args, 'invitation_id'),
      }),
  ),
  tool(
    'invite_links_list',
    'List active invite links for a tree (owner only).',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => apiData(ctx, 'GET', treePath(needString(args, 'tree_id'), '/links')),
  ),
  tool(
    'invite_link_create',
    'Create a 30-day invite link for a tree as admin (can contribute) or member (can only view).',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        role: { type: 'string', enum: ['admin', 'member'] },
      },
      required: ['tree_id', 'role'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(ctx, 'POST', treePath(needString(args, 'tree_id'), '/links'), {
        role: needString(args, 'role'),
      }),
  ),
  tool(
    'invite_link_delete',
    'Turn off an invite link.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema, token: { type: 'string' } },
      required: ['tree_id', 'token'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'DELETE',
        treePath(needString(args, 'tree_id'), `/links/${enc(needString(args, 'token'))}`),
      ),
  ),
  tool(
    'invite_link_get',
    'Inspect an invite link token (tree name and role).',
    {
      type: 'object',
      properties: { token: { type: 'string' } },
      required: ['token'],
      additionalProperties: false,
    },
    async (args, ctx) => apiData(ctx, 'GET', `/api/join/${enc(needString(args, 'token'))}`),
  ),
  tool(
    'invite_link_accept',
    'Join a tree using an invite link token as the current user.',
    {
      type: 'object',
      properties: { token: { type: 'string' } },
      required: ['token'],
      additionalProperties: false,
    },
    async (args, ctx) => apiData(ctx, 'POST', `/api/join/${enc(needString(args, 'token'))}`, {}),
  ),
  tool(
    'messages_list',
    'List family chat messages for a tree.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema },
      required: ['tree_id'],
      additionalProperties: false,
    },
    async (args, ctx) => apiData(ctx, 'GET', treePath(needString(args, 'tree_id'), '/messages')),
  ),
  tool(
    'message_send',
    'Send a message in the tree family chat.',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema, body: { type: 'string' } },
      required: ['tree_id', 'body'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(ctx, 'POST', treePath(needString(args, 'tree_id'), '/messages'), {
        body: needString(args, 'body'),
      }),
  ),
  tool(
    'message_react',
    'Toggle a reaction on a chat message (❤️, 👍, 😂, 😮 or 😢).',
    {
      type: 'object',
      properties: {
        tree_id: treeIdSchema,
        message_id: messageIdSchema,
        emoji: { type: 'string', enum: ['❤️', '👍', '😂', '😮', '😢'] },
      },
      required: ['tree_id', 'message_id', 'emoji'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'POST',
        treePath(
          needString(args, 'tree_id'),
          `/messages/${enc(needString(args, 'message_id'))}/reactions`,
        ),
        { emoji: needString(args, 'emoji') },
      ),
  ),
  tool(
    'message_delete',
    'Delete a chat message (author or tree owner).',
    {
      type: 'object',
      properties: { tree_id: treeIdSchema, message_id: messageIdSchema },
      required: ['tree_id', 'message_id'],
      additionalProperties: false,
    },
    async (args, ctx) =>
      apiData(
        ctx,
        'DELETE',
        treePath(needString(args, 'tree_id'), `/messages/${enc(needString(args, 'message_id'))}`),
      ),
  ),
];

const toolByName = new Map(tools.map((entry) => [entry.name, entry]));

const toolResult = (value: unknown) => {
  if (typeof value === 'string') {
    return { content: [{ type: 'text', text: value }] };
  }
  const text = JSON.stringify(value ?? null, null, 2);
  const result: Record<string, unknown> = { content: [{ type: 'text', text }] };
  if (isObject(value)) result.structuredContent = value;
  return result;
};

const handleToolCall = async (params: unknown, ctx: ToolContext) => {
  if (!isObject(params) || typeof params.name !== 'string') {
    throw new RpcError(-32602, 'tools/call requires a tool name');
  }
  const definition = toolByName.get(params.name);
  if (!definition) throw new RpcError(-32602, `Unknown tool: ${params.name}`);
  const args = isObject(params.arguments) ? params.arguments : {};
  try {
    const invalid = validateSchema(definition.inputSchema, args, 'arguments');
    if (invalid) {
      return { isError: true, content: [{ type: 'text', text: `Invalid arguments: ${invalid}` }] };
    }
    const result = await definition.handler(args, { ...ctx, toolName: params.name });
    return toolResult(result);
  } catch (err) {
    return {
      isError: true,
      content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
    };
  }
};

const handleRpc = async (message: unknown, ctx: ToolContext): Promise<unknown | null> => {
  if (!isObject(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    throw new RpcError(-32600, 'Invalid Request');
  }
  const isNotification = !Object.prototype.hasOwnProperty.call(message, 'id');
  if (isNotification) return null;
  const id = message.id;
  const params = isObject(message.params) ? message.params : {};
  try {
    let result: unknown;
    switch (message.method) {
      case 'initialize': {
        const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
        result = {
          protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions:
            'Belong family-tree MCP server. Authenticate with an API key (create one with api_key_create after signing in, then send Authorization: Bearer belong_... or x-api-key: belong_...). auth_sign_in / auth_sign_up / auth_guest return a short-lived session token you can use to create your first API key. Tools cover trees, people, relationships, memories, places, media, custom fields, sources, collaboration, GEDCOM import/export, full backups and API key management.',
        };
        break;
      }
      case 'ping':
        result = {};
        break;
      case 'tools/list':
        result = {
          tools: tools.map(({ name, description, inputSchema }) => ({
            name,
            description,
            inputSchema,
          })),
        };
        break;
      case 'tools/call':
        result = await handleToolCall(params, ctx);
        break;
      case 'resources/list':
        result = { resources: [] };
        break;
      case 'resources/templates/list':
        result = { resourceTemplates: [] };
        break;
      case 'prompts/list':
        result = { prompts: [] };
        break;
      default:
        throw new RpcError(-32601, `Method not found: ${message.method}`);
    }
    return { jsonrpc: '2.0', id, result };
  } catch (err) {
    if (err instanceof RpcError) {
      return { jsonrpc: '2.0', id, error: { code: err.code, message: err.message } };
    }
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message: err instanceof Error ? err.message : 'Internal error' },
    };
  }
};

const jsonResponse = (body: unknown, status = 200) => {
  const text = JSON.stringify(body);
  return new Response(text, {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-length': String(Buffer.byteLength(text, 'utf8')),
      'mcp-protocol-version': PROTOCOL_VERSIONS[0],
      'cache-control': 'no-store',
    },
  });
};

const corsHeaders = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, GET, DELETE, OPTIONS',
  'access-control-allow-headers':
    'Content-Type, Authorization, Accept, x-api-key, Mcp-Session-Id, mcp-protocol-version',
  'access-control-expose-headers': 'Mcp-Session-Id',
};

export function mcpRoutes(dispatch: Dispatch) {
  const handler = async (context: {
    request: Request;
    body: unknown;
    set: { status?: number | string };
  }) => {
    const method = context.request.method;
    if (method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }
    if (method === 'GET') {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32000,
            message: 'This MCP server is stateless; send JSON-RPC requests with POST to /mcp.',
          },
        }),
        {
          status: 405,
          headers: {
            ...corsHeaders,
            'content-type': 'application/json; charset=utf-8',
            allow: 'POST, OPTIONS',
          },
        },
      );
    }
    if (method === 'DELETE') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }
    if (method !== 'POST') {
      return new Response(JSON.stringify({ error: 'Method not allowed' }), {
        status: 405,
        headers: { ...corsHeaders, 'content-type': 'application/json' },
      });
    }

    let payload: unknown = context.body;
    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload);
      } catch {
        return jsonResponse({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error' },
        });
      }
    }
    if (!payload) {
      return jsonResponse({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' },
      });
    }

    const rpcContext: ToolContext = { request: context.request, dispatch };
    if (Array.isArray(payload)) {
      const responses: unknown[] = [];
      for (const message of payload) {
        try {
          const response = await handleRpc(message, rpcContext);
          if (response) responses.push(response);
        } catch (err) {
          responses.push({
            jsonrpc: '2.0',
            id: isObject(message) ? (message.id ?? null) : null,
            error: {
              code: err instanceof RpcError ? err.code : -32603,
              message: err instanceof Error ? err.message : 'Internal error',
            },
          });
        }
      }
      if (responses.length === 0) {
        return new Response(null, { status: 202, headers: corsHeaders });
      }
      const response = jsonResponse(responses);
      for (const [name, value] of Object.entries(corsHeaders)) response.headers.set(name, value);
      return response;
    }

    try {
      const response = await handleRpc(payload, rpcContext);
      if (!response) {
        return new Response(null, { status: 202, headers: corsHeaders });
      }
      const result = jsonResponse(response);
      for (const [name, value] of Object.entries(corsHeaders)) result.headers.set(name, value);
      return result;
    } catch (err) {
      const result = jsonResponse({
        jsonrpc: '2.0',
        id: isObject(payload) ? (payload.id ?? null) : null,
        error: {
          code: err instanceof RpcError ? err.code : -32600,
          message: err instanceof Error ? err.message : 'Invalid Request',
        },
      });
      for (const [name, value] of Object.entries(corsHeaders)) result.headers.set(name, value);
      return result;
    }
  };

  return new Elysia()
    .all('/mcp', handler)
    .all('/mcp/', handler)
    .all('/api/mcp', handler)
    .post('/', handler);
}

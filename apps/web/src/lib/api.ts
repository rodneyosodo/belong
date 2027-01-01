import { env } from './env';
import type { ParsedPerson, ParsedRelationship } from './gedcom';
import { trackSave } from './save-state';

export interface TreeSource {
  id: string;
  name: string;
  available: boolean;
  person_count: number;
}

export interface Tree {
  id: string;
  name: string;
  description: string;
  cover_image: string;
  is_public: boolean;
  created_at: string;
  updated_at: string;
  member_count?: number;
  person_count?: number;
  user_role?: 'owner' | 'admin' | 'member' | 'public';
  /** A combined tree is a live, read-only view over two or more source trees. */
  kind?: 'standard' | 'combined';
  source_count?: number;
  sources?: TreeSource[];
}

export const request = <T>(path: string, options?: RequestInit): Promise<T> => {
  const response = send<T>(path, options);
  return options?.method ? trackSave(response) : response;
};

async function send<T>(path: string, options?: RequestInit): Promise<T> {
  const payload = options?.body;
  const isForm = payload instanceof FormData;
  // Plain GETs and DELETEs stay simple CORS requests; only JSON bodies need the header
  // (and the multipart boundary for FormData is set by the browser).
  const headers = new Headers(options?.headers);
  if (!isForm && payload != null && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const method = (options?.method ?? 'GET').toUpperCase();
  const init: RequestInit = {
    credentials: 'include',
    ...options,
    headers,
  };
  // Revalidate with the ETag the server sent; unchanged trees come back as an empty 304.
  if (method === 'GET' && !init.cache) init.cache = 'no-cache';
  const res = await fetch(`${env.BELONG_BACKEND_URL}${path}`, init);

  if (!res.ok) {
    const error = await res.json().catch(() => ({ error: 'Request failed' }));
    throw new Error(error.error ?? `Request failed with status ${res.status}`);
  }

  return res.json();
}

export const treeApi = {
  list: (opts?: { stats?: boolean }) =>
    request<{ owned: Tree[]; shared: Tree[] }>(
      `/api/trees${opts?.stats === false ? '?stats=0' : ''}`,
    ),

  get: (id: string, opts?: { stats?: boolean }) =>
    request<Tree>(`/api/trees/${id}${opts?.stats === false ? '?stats=0' : ''}`),

  /** Everything the tree view needs in one compressed response and one round trip. */
  bootstrap: (id: string) => request<TreeBootstrap>(`/api/trees/${id}/bootstrap`),

  create: (data: { name: string; description?: string; source_tree_ids?: string[] }) =>
    request<Tree>('/api/trees', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateSources: (id: string, source_tree_ids: string[]) =>
    request<{ success: boolean; sources: TreeSource[] }>(`/api/trees/${id}/sources`, {
      method: 'PUT',
      body: JSON.stringify({ source_tree_ids }),
    }),

  update: (
    id: string,
    data: Partial<Pick<Tree, 'name' | 'description' | 'cover_image' | 'is_public'>>,
  ) =>
    request<Tree>(`/api/trees/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  delete: (id: string) =>
    request<{ success: boolean }>(`/api/trees/${id}`, {
      method: 'DELETE',
    }),
};

export interface PersonOrigin {
  tree_id: string;
  tree_name: string;
  person_id: string;
}

export interface Person {
  id: string;
  tree_id: string;
  first_name: string;
  last_name: string;
  gender: string;
  date_of_birth: string;
  date_of_death: string;
  bio: string;
  avatar_url: string;
  is_deceased: boolean;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  /** Present on people in a combined tree: the source-tree copies they came from. */
  origins?: PersonOrigin[];
}

export interface Relationship {
  id: string;
  tree_id: string;
  person_a_id: string;
  person_b_id: string;
  type: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export type NewRelationship = {
  id?: string;
  person_a_id: string;
  person_b_id: string;
  type: string;
  metadata?: Record<string, unknown>;
};

export const personApi = {
  get: (personId: string) => request<Person>(`/api/persons/${personId}`),

  list: (treeId: string) => request<Person[]>(`/api/trees/${treeId}/persons`),

  create: (treeId: string, data: Partial<Person> & { relationships?: NewRelationship[] }) =>
    request<Person>(`/api/trees/${treeId}/persons`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  update: (treeId: string, personId: string, data: Partial<Person>) =>
    request<Person>(`/api/trees/${treeId}/persons/${personId}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  delete: (treeId: string, personId: string) =>
    request<{ success: boolean }>(`/api/trees/${treeId}/persons/${personId}`, {
      method: 'DELETE',
    }),

  restore: (treeId: string, personId: string) =>
    request(`/api/trees/${treeId}/persons/${personId}/restore`, { method: 'POST' }),
};

export const relationshipApi = {
  list: (treeId: string) => request<Relationship[]>(`/api/trees/${treeId}/relationships`),

  create: (treeId: string, data: NewRelationship) =>
    request<Relationship>(`/api/trees/${treeId}/relationships`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  delete: (treeId: string, relationshipId: string) =>
    request<{ success: boolean }>(`/api/trees/${treeId}/relationships/${relationshipId}`, {
      method: 'DELETE',
    }),

  update: (treeId: string, relationshipId: string, metadata: Record<string, unknown>) =>
    request<Relationship>(`/api/trees/${treeId}/relationships/${relationshipId}`, {
      method: 'PUT',
      body: JSON.stringify({ metadata }),
    }),

  restore: (treeId: string, relationshipId: string) =>
    request(`/api/trees/${treeId}/relationships/${relationshipId}/restore`, { method: 'POST' }),
};

export interface TreeLayout {
  layout_mode: 'TB' | 'LR' | 'FREE';
  node_positions: Record<string, { x: number; y: number }>;
  layouts: Record<string, Record<string, { x: number; y: number }>>;
}

export interface TreeBootstrap {
  tree: Tree;
  persons: Person[];
  relationships: Relationship[];
  memories: Memory[];
  places: Place[];
  media: Media[];
  fields: TreeField[];
  sources: Source[];
  layout: TreeLayout;
}

export interface CombinedData {
  tree: Tree;
  persons: Person[];
  relationships: Relationship[];
  memories: Memory[];
  places: Place[];
  media: Media[];
  fields: TreeField[];
  sources: Source[];
  layout: TreeLayout;
}

export const combinedApi = {
  get: (treeId: string) => request<CombinedData>(`/api/trees/${treeId}/combined`),
  setMatch: (
    treeId: string,
    person_a_id: string,
    person_b_id: string,
    relation: 'same' | 'different' | 'auto',
  ) =>
    request<{ success: boolean; person_id: string | null; cleared_rules: number }>(
      `/api/trees/${treeId}/matches`,
      {
        method: 'POST',
        body: JSON.stringify({ person_a_id, person_b_id, relation }),
      },
    ),
};

export const layoutApi = {
  get: (treeId: string) => request<TreeLayout>(`/api/trees/${treeId}/layout`),

  save: (treeId: string, data: Partial<TreeLayout>) =>
    request<TreeLayout>(`/api/trees/${treeId}/layout`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
};

export interface ImportResult {
  import_id: string;
  person_count: number;
  merged_count: number;
  relationship_count: number;
}

export const importApi = {
  gedcom: (
    treeId: string,
    data: {
      persons: (ParsedPerson & { existing_id?: string })[];
      relationships: ParsedRelationship[];
    },
  ) =>
    request<ImportResult>(`/api/trees/${treeId}/import`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  undo: (treeId: string, importId: string) =>
    request(`/api/trees/${treeId}/imports/${importId}`, { method: 'DELETE' }),
};

export async function uploadCoverImage(
  treeId: string,
  file: File,
): Promise<{ success: boolean; cover_image: string }> {
  const body = new FormData();
  body.append('file', file);
  body.append('treeId', treeId);

  const res = await fetch(`${env.BELONG_BACKEND_URL}/api/upload/cover`, {
    method: 'POST',
    credentials: 'include',
    body,
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Upload failed' }));
    throw new Error(err.error ?? 'Upload failed');
  }

  return res.json();
}

export interface TreeField {
  id: string;
  tree_id: string;
  key: string;
  label: string;
  hint: string;
  position: number;
  created_at: string;
}

export interface Source {
  id: string;
  tree_id: string;
  person_id: string;
  title: string;
  url: string;
  note: string;
  created_at: string;
}

export interface Memory {
  id: string;
  type: string;
  title: string;
  date: string;
  body: string;
  pinned: boolean;
  author: string | null;
  person_ids: string[];
  created_at: string;
}

export interface Residence {
  person_id: string;
  from_date: string;
  to_date: string;
}

export interface Place {
  id: string;
  name: string;
  address: string;
  notes: string;
  residences: Residence[];
}

export interface Media {
  id: string;
  person_id: string | null;
  memory_id: string | null;
  name: string;
  mime: string;
  size: number;
}

export interface Message {
  id: string;
  user_id: string;
  author: string;
  author_image: string | null;
  body: string;
  reactions: Record<string, string[]>;
  created_at: string;
}

export interface InviteLink {
  token: string;
  role: 'admin' | 'member';
  expires_at: string;
}

function collection<T>(name: string) {
  const base = (treeId: string) => `/api/trees/${treeId}/${name}`;
  return {
    list: (treeId: string) => request<T[]>(base(treeId)),
    create: (treeId: string, data: Partial<T>) =>
      request<T>(base(treeId), { method: 'POST', body: JSON.stringify(data) }),
    update: (treeId: string, id: string, data: Partial<T>) =>
      request<T>(`${base(treeId)}/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (treeId: string, id: string) => request(`${base(treeId)}/${id}`, { method: 'DELETE' }),
  };
}

export const memoryApi = collection<Memory>('memories');
export const placeApi = collection<Place>('places');
export const fieldApi = collection<TreeField>('fields');
export const sourceApi = collection<Source>('sources');
export const linkApi = collection<InviteLink>('links');
export const messageApi = {
  ...collection<Message>('messages'),
  react: (treeId: string, id: string, emoji: string) =>
    request<Message>(`/api/trees/${treeId}/messages/${id}/reactions`, {
      method: 'POST',
      body: JSON.stringify({ emoji }),
    }),
};

export interface Update {
  id: string;
  kind: 'person' | 'import' | 'memory' | 'place' | 'media' | 'removed' | 'merged';
  user_id: string | null;
  author: string | null;
  created_at: string;
  /** Things added, and how many different people or titles they concern. */
  count: number;
  total: number;
  names: string[];
  target: string;
}

export const updatesApi = (treeId: string) => request<Update[]>(`/api/trees/${treeId}/updates`);

export interface HistoryEntry {
  id: string;
  action: string;
  /** Field changes are [before, after] pairs; relationships and merges add who the other was. */
  changes: Record<string, unknown>;
  created_at: string;
  user_id: string | null;
  author: string | null;
  other_name: string | null;
  /** Set on a merge that can still be undone. */
  merge_id: string | null;
  api_key_id?: string | null;
  api_key_name?: string | null;
  api_key_prefix?: string | null;
  client?: string | null;
  tool?: string | null;
}

export interface RevisionEntry {
  id: string;
  tree_id: string;
  revision: number;
  action: string;
  summary: string;
  audit_id: string | null;
  created_at: string;
  user_id: string | null;
  actor_name: string;
  api_key_id: string | null;
  api_key_name: string | null;
  api_key_prefix: string | null;
  client: string;
  tool: string | null;
  changes: Record<string, unknown>;
  person_count: number;
  relationship_count: number;
  memory_count: number;
  media_count: number;
}

export interface AuditEntry {
  id: string;
  tree_id: string;
  user_id: string | null;
  actor_name: string;
  actor_email: string;
  api_key_id: string | null;
  api_key_name: string | null;
  api_key_prefix: string | null;
  client: string;
  tool: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  summary: string;
  changes: Record<string, unknown>;
  metadata: Record<string, unknown>;
  created_at: string;
}

export const historyApi = {
  revisions: (treeId: string, opts?: { limit?: number; offset?: number; q?: string }) => {
    const params = new URLSearchParams();
    if (opts?.q) params.set('q', opts.q);
    if (opts?.limit !== undefined) params.set('limit', String(opts.limit));
    if (opts?.offset !== undefined) params.set('offset', String(opts.offset));
    const query = params.toString() ? `?${params}` : '';
    return request<RevisionEntry[]>(`/api/trees/${treeId}/revisions${query}`);
  },
  revision: (treeId: string, revisionId: string) =>
    request<RevisionEntry & { snapshot: Record<string, unknown> }>(
      `/api/trees/${treeId}/revisions/${revisionId}`,
    ),
  restore: (treeId: string, revisionId: string) =>
    request<{
      success: boolean;
      restored_revision_id: string;
      revision_id: string | null;
      audit_id: string;
    }>(`/api/trees/${treeId}/revisions/${revisionId}/restore`, { method: 'POST' }),
  audit: (
    treeId: string,
    opts?: {
      action?: string;
      q?: string;
      entity_type?: string;
      entity_id?: string;
      client?: string;
      api_key_id?: string;
      actor_user_id?: string;
      limit?: number;
      offset?: number;
    },
  ) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(opts ?? {})) {
      if (value !== undefined && value !== '') params.set(key, String(value));
    }
    const query = params.toString() ? `?${params}` : '';
    return request<AuditEntry[]>(`/api/trees/${treeId}/audit${query}`);
  },
};

export const mergeApi = {
  merge: (treeId: string, keepId: string, removeId: string, person: Partial<Person>) =>
    request<{ id: string }>(`/api/trees/${treeId}/persons/${keepId}/merge`, {
      method: 'POST',
      body: JSON.stringify({ remove_id: removeId, person }),
    }),
  undo: (treeId: string, mergeId: string) =>
    request(`/api/trees/${treeId}/merges/${mergeId}`, { method: 'DELETE' }),
  distinct: (treeId: string) =>
    request<{ person_a_id: string; person_b_id: string }[]>(`/api/trees/${treeId}/distinct`),
  markDistinct: (treeId: string, a: string, b: string) =>
    request(`/api/trees/${treeId}/distinct`, {
      method: 'POST',
      body: JSON.stringify({ person_a_id: a, person_b_id: b }),
    }),
  history: (treeId: string, personId: string) =>
    request<HistoryEntry[]>(`/api/trees/${treeId}/persons/${personId}/history`),
};

export const mediaApi = {
  ...collection<Media>('media'),
  upload: (treeId: string, file: File, owner: { person_id?: string; memory_id?: string }) => {
    const body = new FormData();
    body.append('file', file);
    for (const [key, value] of Object.entries(owner)) body.append(key, value);
    return request<Media>(`/api/trees/${treeId}/media`, { method: 'POST', body });
  },
};

/** Photos, avatars and covers are stored as "/api/…" URLs (or, for older ones, a data URL). */
export const mediaUrl = (src: string) =>
  src.startsWith('/') && !src.startsWith('//') ? env.BELONG_BACKEND_URL + src : src;

export const treeMembersApi = (treeId: string) =>
  request<{ id: string; name: string; image: string | null; role: string }[]>(
    `/api/trees/${treeId}/people`,
  );

export const joinApi = {
  get: (token: string) =>
    request<{ tree_name: string; role: InviteLink['role'] }>(`/api/join/${token}`),
  accept: (token: string) => request<{ tree_id: string }>(`/api/join/${token}`, { method: 'POST' }),
};

export const backupApi = {
  download: (treeId: string) => request<Record<string, unknown>>(`/api/trees/${treeId}/backup`),
  restore: (json: string) =>
    request<{ id: string; name: string }>('/api/trees/restore', { method: 'POST', body: json }),
};

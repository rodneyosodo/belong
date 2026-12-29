import { beforeAll, describe, expect, test } from 'bun:test';

// Needs a disposable Postgres: BELONG_TEST_DB_URI=postgresql://... bun test
const uri = Bun.env.BELONG_TEST_DB_URI;
if (uri) {
  Bun.env.BELONG_DB_URI = uri;
  Bun.env.BETTER_AUTH_SECRET ??= 'test-secret-test-secret-test-secret';
  Bun.env.BETTER_AUTH_URL = 'http://localhost:5090';
  Bun.env.BELONG_FRONTEND_URL = 'http://localhost:5091';
}

type User = (
  method: string,
  path: string,
  body?: unknown,
) => Promise<{ status: number; data: any }>;

describe.skipIf(!uri)('api', () => {
  let app: typeof import('../src/app').app;
  let owner: User, editor: User, viewer: User, stranger: User;
  const nobody: User = (...a) => client()(...a);

  function client(token?: string): User {
    return async (method, path, body) => {
      const headers: Record<string, string> = { origin: 'http://localhost:5091' };
      if (token) headers.authorization = `Bearer ${token}`;
      if (body && !(body instanceof FormData)) headers['content-type'] = 'application/json';
      const init: RequestInit = { method, headers };
      if (body) init.body = body instanceof FormData ? body : JSON.stringify(body);
      const res = await app.handle(new Request(`http://localhost:5090${path}`, init));
      const text = await res.text();
      let data: any = text;
      try {
        data = JSON.parse(text);
      } catch {}
      return { status: res.status, data };
    };
  }

  async function signUp(name: string, token?: string): Promise<User> {
    const { data } = await client(token)('POST', '/api/auth/sign-up/email', {
      name,
      email: `${name}-${crypto.randomUUID()}@example.com`,
      password: 'correct horse battery',
    });
    return client(data.token);
  }

  const newTree = async (user: User) =>
    (await user('POST', '/api/trees', { name: 'Test' })).data.id as string;
  const add = async (tree: string, first_name: string, extra = {}) =>
    (await owner('POST', `/api/trees/${tree}/persons`, { first_name, ...extra })).data;
  const relate = (tree: string, a: any, b: any, type: string) =>
    owner('POST', `/api/trees/${tree}/relationships`, {
      person_a_id: a.id,
      person_b_id: b.id,
      type,
    });
  async function join(tree: string, user: User, role: string) {
    const { data } = await owner('POST', `/api/trees/${tree}/links`, { role });
    return user('POST', `/api/join/${data.token}`);
  }

  beforeAll(async () => {
    const { runMigrations } = await import('../src/lib/migrate');
    await runMigrations();
    ({ app } = await import('../src/app'));
    [owner, editor, viewer, stranger] = await Promise.all(
      ['owner', 'editor', 'viewer', 'stranger'].map((n) => signUp(n)),
    );
  });

  test('roles: every write is refused to viewers, strangers and the public', async () => {
    const tree = await newTree(owner);
    const p = await add(tree, 'Ada');
    const q = await add(tree, 'Bob');
    const base = `/api/trees/${tree}`;
    expect((await join(tree, editor, 'admin')).data.tree_id).toBe(tree);
    expect((await join(tree, viewer, 'member')).status).toBe(200);

    const writes: [string, string, unknown?][] = [
      ['POST', `${base}/persons`, { first_name: 'X' }],
      ['PUT', `${base}/persons/${p.id}`, { first_name: 'X' }],
      ['DELETE', `${base}/persons/${p.id}`],
      ['POST', `${base}/persons/${p.id}/restore`],
      ['POST', `${base}/relationships`, { person_a_id: p.id, person_b_id: q.id, type: 'spouse' }],
      ['POST', `${base}/import`, { persons: [{ first_name: 'X' }], relationships: [] }],
      ['PUT', `${base}/layout`, { layout_mode: 'TB' }],
      ['POST', `${base}/memories`, { title: 'X' }],
      ['POST', `${base}/places`, { name: 'X' }],
      ['POST', `${base}/media`, new FormData()],
      ['PUT', base, { name: 'X' }],
      ['DELETE', base],
      ['POST', `${base}/links`, { role: 'admin' }],
    ];
    for (const isPublic of [false, true]) {
      await owner('PUT', base, { is_public: isPublic });
      const read = isPublic ? 200 : 404;
      for (const path of ['', '/persons', '/relationships', '/layout', '/memories', '/places']) {
        expect((await viewer('GET', base + path)).status).toBe(200);
        expect((await stranger('GET', base + path)).status).toBe(read);
        expect((await nobody('GET', base + path)).status).toBe(isPublic ? 200 : 401);
      }
      for (const [method, path, body] of writes) {
        expect([path, (await viewer(method, path, body)).status]).toEqual([path, 403]);
        expect([path, (await stranger(method, path, body)).status]).toEqual([
          path,
          isPublic ? 403 : 404,
        ]);
        expect([path, (await nobody(method, path, body)).status]).toEqual([path, 401]);
      }
      expect((await stranger('GET', `${base}/messages`)).status).toBe(isPublic ? 403 : 404);
      expect((await nobody('GET', `${base}/backup`)).status).toBe(401);
    }
    expect((await owner('GET', `${base}/persons`)).data.map((x: any) => x.first_name)).toEqual([
      'Ada',
      'Bob',
    ]);

    // Editors change content, not the tree itself.
    expect((await editor('POST', `${base}/persons`, { first_name: 'Eve' })).status).toBe(200);
    expect((await editor('DELETE', base)).status).toBe(403);
    expect((await editor('GET', `${base}/links`)).status).toBe(403);
  });

  test('joining again never changes an existing role', async () => {
    const tree = await newTree(owner);
    await join(tree, owner, 'member');
    expect((await owner('GET', `/api/trees/${tree}`)).data.user_role).toBe('owner');
    expect((await owner('GET', '/api/join/nope')).status).toBe(404);
  });

  test('a revoked link stops working', async () => {
    const tree = await newTree(owner);
    const { data } = await owner('POST', `/api/trees/${tree}/links`, { role: 'member' });
    expect((await nobody('GET', `/api/join/${data.token}`)).data).toEqual({
      tree_name: 'Test',
      role: 'member',
    });
    await owner('DELETE', `/api/trees/${tree}/links/${data.token}`);
    expect((await stranger('POST', `/api/join/${data.token}`)).status).toBe(404);
  });

  test('editing one metadata key keeps the others', async () => {
    const tree = await newTree(owner);
    const p = await add(tree, 'Ada', { metadata: { notes: 'Kept', occupation: 'Baker' } });
    const { data } = await owner('PUT', `/api/trees/${tree}/persons/${p.id}`, {
      last_name: 'Lovelace',
      metadata: { occupation: 'Mathematician' },
    });
    expect(data.metadata).toEqual({ notes: 'Kept', occupation: 'Mathematician' });
    expect(data.last_name).toBe('Lovelace');
    expect((await owner('PUT', `/api/trees/${tree}/persons/${p.id}`, {})).status).toBe(400);
  });

  test('relationship rules', async () => {
    const tree = await newTree(owner);
    const other = await newTree(owner);
    const [gran, mum, dad, kid, extra] = await Promise.all(
      ['Gran', 'Mum', 'Dad', 'Kid', 'Extra'].map((n) => add(tree, n)),
    );
    const outsider = await add(other, 'Outsider');
    expect((await relate(tree, gran, mum, 'child')).status).toBe(200);
    expect((await relate(tree, mum, kid, 'parent')).status).toBe(200);
    expect((await relate(tree, dad, kid, 'child')).status).toBe(200);
    expect((await relate(tree, extra, kid, 'child')).status).toBe(409); // a third birth parent
    expect((await relate(tree, extra, kid, 'step-parent')).status).toBe(200);
    expect((await relate(tree, mum, kid, 'adopted')).status).toBe(409); // duplicate pair
    expect((await relate(tree, kid, gran, 'child')).status).toBe(400); // cycle
    expect((await relate(tree, gran, kid, 'spouse')).status).toBe(400);
    expect((await relate(tree, mum, mum, 'spouse')).status).toBe(400);
    expect((await relate(tree, mum, dad, 'nonsense')).status).toBe(400);
    expect((await relate(tree, mum, outsider, 'spouse')).status).toBe(400);
    const { data } = await relate(tree, mum, dad, 'spouse');
    const url = `/api/trees/${tree}/relationships/${data.id}`;
    expect((await owner('PUT', url, { metadata: { date: '1970' } })).data.metadata.date).toBe(
      '1970',
    );
    await owner('DELETE', url);
    expect((await owner('GET', `/api/trees/${tree}/relationships`)).data).toHaveLength(4);
    await owner('POST', `${url}/restore`);
    expect((await owner('GET', `/api/trees/${tree}/relationships`)).data).toHaveLength(5);
  });

  test('deleting a person can be undone without losing anything', async () => {
    const tree = await newTree(owner);
    const [a, b] = [await add(tree, 'A'), await add(tree, 'B')];
    await relate(tree, a, b, 'spouse');
    await owner('POST', `/api/trees/${tree}/memories`, {
      title: 'Wedding',
      person_ids: [a.id, b.id],
    });
    await owner('DELETE', `/api/trees/${tree}/persons/${a.id}`);
    expect((await owner('GET', `/api/trees/${tree}/relationships`)).data).toEqual([]);
    expect((await owner('GET', `/api/trees/${tree}/memories`)).data[0].person_ids).toEqual([b.id]);
    expect((await owner('GET', `/api/persons/${a.id}`)).status).toBe(404);
    await owner('POST', `/api/trees/${tree}/persons/${a.id}/restore`);
    expect((await owner('GET', `/api/trees/${tree}/relationships`)).data).toHaveLength(1);
    expect((await owner('GET', `/api/trees/${tree}/memories`)).data[0].person_ids).toHaveLength(2);
  });

  test('import merges into existing people and undoes cleanly', async () => {
    const tree = await newTree(owner);
    const ada = await add(tree, 'Ada', { date_of_birth: '1815', metadata: { notes: 'Mine' } });
    const before = (await owner('GET', `/api/trees/${tree}/persons`)).data;
    const { data } = await owner('POST', `/api/trees/${tree}/import`, {
      persons: [
        {
          existing_id: ada.id,
          first_name: 'Augusta',
          last_name: 'King',
          date_of_death: '1852',
          metadata: { notes: 'Theirs', occupation: 'Mathematician' },
        },
        { first_name: 'Byron', date_of_birth: '1836' },
      ],
      relationships: [
        { person_a_id: 0, person_b_id: 1, type: 'child' },
        { person_a_id: 0, person_b_id: 1, type: 'child' },
      ],
    });
    expect(data).toMatchObject({ person_count: 1, merged_count: 1, relationship_count: 1 });
    const merged = (await owner('GET', `/api/persons/${ada.id}`)).data;
    expect(merged).toMatchObject({
      first_name: 'Ada',
      last_name: 'King',
      is_deceased: true,
      metadata: { notes: 'Mine', occupation: 'Mathematician' },
    });
    const undo = `/api/trees/${tree}/imports/${data.import_id}`;
    expect((await owner('DELETE', undo)).status).toBe(200);
    expect((await owner('DELETE', undo)).status).toBe(404);
    const after = (await owner('GET', `/api/trees/${tree}/persons`)).data;
    const strip = ({ updated_at: _, ...p }: any) => p;
    expect(after.map(strip)).toEqual(before.map(strip));

    for (const bad of [
      { persons: [] },
      { persons: [{}], relationships: [{ person_a_id: 0, person_b_id: 9, type: 'child' }] },
      { persons: [{}], relationships: [{ person_a_id: 0, person_b_id: 0, type: 'x' }] },
      { persons: [{ existing_id: crypto.randomUUID() }], relationships: [] },
    ]) {
      expect((await owner('POST', `/api/trees/${tree}/import`, bad)).status).toBe(400);
    }
  });

  test('a large import is fast', async () => {
    const tree = await newTree(owner);
    const persons = Array.from({ length: 5000 }, (_, i) => ({ first_name: `P${i}` }));
    const relationships = persons
      .slice(1)
      .map((_, i) => ({ person_a_id: i >> 1, person_b_id: i + 1, type: 'child' }));
    const started = performance.now();
    const { data } = await owner('POST', `/api/trees/${tree}/import`, { persons, relationships });
    expect(data.relationship_count).toBe(4999);
    expect(performance.now() - started).toBeLessThan(4000);
  });

  test('memories, places and media', async () => {
    const tree = await newTree(owner);
    const base = `/api/trees/${tree}`;
    const p = await add(tree, 'Ada');
    const memory = (
      await owner('POST', `${base}/memories`, {
        title: 'School',
        date: 'c. 1820',
        person_ids: [p.id],
      })
    ).data;
    expect(memory).toMatchObject({ title: 'School', person_ids: [p.id], author: 'owner' });
    expect(
      (await owner('PUT', `${base}/memories/${memory.id}`, { pinned: true })).data.pinned,
    ).toBe(true);
    expect((await owner('PUT', `${base}/memories/${memory.id}`, { title: ' ' })).status).toBe(400);
    expect((await owner('POST', `${base}/memories`, {})).status).toBe(400);

    const place = (
      await owner('POST', `${base}/places`, {
        name: 'Home',
        residences: [{ person_id: p.id, from_date: '1815', to_date: '1835' }],
      })
    ).data;
    expect(place.residences).toEqual([{ person_id: p.id, from_date: '1815', to_date: '1835' }]);
    const moved = await owner('PUT', `${base}/places/${place.id}`, { residences: [] });
    expect(moved.data).toMatchObject({ name: 'Home', residences: [] });
    expect((await owner('DELETE', `${base}/places/${place.id}`)).status).toBe(200);

    const upload = (type: string, size = 4) => {
      const name = `x.${type.split('/')[1].split('+')[0]}`;
      const form = new FormData();
      form.append('file', new File([new Uint8Array(size)], name, { type }));
      form.append('memory_id', memory.id);
      return owner('POST', `${base}/media`, form);
    };
    const media = (await upload('image/png')).data;
    expect(media).toMatchObject({ memory_id: memory.id, size: 4, mime: 'image/png' });
    expect((await upload('image/svg+xml')).status).toBe(400);
    expect((await upload('text/html')).status).toBe(400);
    expect((await upload('image/png', 11 * 1024 * 1024)).status).toBe(400);
    expect((await owner('GET', `/api/media/${media.id}`)).status).toBe(200);
    expect((await stranger('GET', `/api/media/${media.id}`)).status).toBe(404);
    expect((await nobody('GET', `/api/media/${media.id}`)).status).toBe(401);
    await owner('DELETE', `${base}/memories/${memory.id}`);
    expect((await owner('GET', `/api/media/${media.id}`)).status).toBe(404);
  });

  test('chat', async () => {
    const tree = await newTree(owner);
    const base = `/api/trees/${tree}`;
    await join(tree, viewer, 'member');
    const m = (await viewer('POST', `${base}/messages`, { body: 'Hello' })).data;
    expect(m).toMatchObject({ author: 'viewer', body: 'Hello', reactions: {} });
    const react = `${base}/messages/${m.id}/reactions`;
    const on = (await owner('POST', react, { emoji: '❤️' })).data;
    expect(on.reactions['❤️']).toHaveLength(1);
    expect((await owner('POST', react, { emoji: '❤️' })).data.reactions['❤️']).toHaveLength(0);
    expect((await owner('POST', react, { emoji: 'x' })).status).toBe(400);
    const mine = (await owner('POST', `${base}/messages`, { body: 'Hi' })).data;
    expect((await viewer('DELETE', `${base}/messages/${mine.id}`)).status).toBe(404);
    expect((await owner('DELETE', `${base}/messages/${m.id}`)).status).toBe(200);
    expect((await owner('GET', `${base}/messages`)).data).toHaveLength(1);
    expect((await owner('GET', `${base}/people`)).data).toHaveLength(2);
  });

  test('history says who changed what', async () => {
    const tree = await newTree(owner);
    const base = `/api/trees/${tree}`;
    await join(tree, editor, 'admin');
    await join(tree, viewer, 'member');
    const [p, kid] = [await add(tree, 'Ann', { date_of_birth: '1950' }), await add(tree, 'Kid')];
    await editor('PUT', `${base}/persons/${p.id}`, {
      date_of_birth: '1951',
      last_name: '',
      metadata: { notes: 'Hi' },
    });
    await editor('PUT', `${base}/persons/${p.id}`, { date_of_birth: '1951' });
    const link = (await relate(tree, p, kid, 'child')).data;
    await owner('DELETE', `${base}/relationships/${link.id}`);
    const history = async (who = viewer) =>
      (await who('GET', `${base}/persons/${p.id}/history`)).data;
    const h = await history();
    expect(h.map((x: any) => [x.action, x.author])).toEqual([
      ['disconnected', 'owner'],
      ['connected', 'owner'],
      ['edited', 'editor'],
      ['added', 'owner'],
    ]);
    expect(h[1]).toMatchObject({ other_name: 'Kid', changes: { type: 'child', parent: false } });
    expect(h[2].changes).toEqual({ date_of_birth: ['1950', '1951'], 'metadata.notes': ['', 'Hi'] });
    expect((await stranger('GET', `${base}/persons/${p.id}/history`)).status).toBe(404);
    await owner('PUT', base, { is_public: true });
    expect((await nobody('GET', `${base}/persons/${p.id}/history`)).status).toBe(401);

    await editor('DELETE', `${base}/persons/${p.id}`);
    const removed = (await owner('GET', `${base}/updates`)).data[0];
    expect(removed).toMatchObject({ kind: 'removed', author: 'editor', target: p.id });
    await owner('POST', `${base}/persons/${p.id}/restore`);
    expect((await owner('GET', `${base}/updates`)).data[0].kind).toBe('person');
    expect((await history()).slice(0, 2).map((x: any) => x.action)).toEqual([
      'restored',
      'removed',
    ]);
  });

  test('merging keeps everything from both, and undo puts it all back', async () => {
    const tree = await newTree(owner);
    const base = `/api/trees/${tree}`;
    const make = (n: string, extra = {}) => add(tree, n, extra);
    const a = await make('Ann', { date_of_birth: '1950', metadata: { notes: 'A' } });
    const b = await make('Ann', { last_name: 'Lee', metadata: { occupation: 'Baker' } });
    const [mum, dad, bob, kid1, kid2] = [
      await make('Mum'),
      await make('Dad'),
      await make('Bob'),
      await make('K1'),
      await make('K2'),
    ];
    await relate(tree, mum, a, 'child');
    await relate(tree, mum, b, 'child');
    await relate(tree, dad, b, 'child');
    await relate(tree, a, bob, 'spouse');
    const second = (await relate(tree, bob, b, 'spouse')).data;
    await owner('PUT', `${base}/relationships/${second.id}`, { metadata: { date: '1970' } });
    await relate(tree, a, kid1, 'child');
    await relate(tree, b, kid2, 'child');
    const pet = await make('Rex', { metadata: { species: 'Dog', owner_id: b.id } });
    await owner('POST', `${base}/memories`, { title: 'Both', person_ids: [a.id, b.id] });
    await owner('POST', `${base}/memories`, { title: 'One', person_ids: [b.id] });
    await owner('POST', `${base}/places`, {
      name: 'Farm',
      residences: [{ person_id: b.id, from_date: '1960', to_date: '' }],
    });
    const form = new FormData();
    form.append('file', new File(['pixels'], 'a.png', { type: 'image/png' }));
    form.append('person_id', b.id);
    await owner('POST', `${base}/media`, form);

    const snapshot = async () => {
      const all = [];
      for (const path of ['persons', 'relationships', 'memories', 'places', 'media']) {
        const rows = (await owner('GET', `${base}/${path}`)).data;
        all.push(
          rows.map(({ updated_at: _, ...r }: any) => ({
            ...r,
            person_ids: r.person_ids?.sort(),
          })),
        );
      }
      return all;
    };
    const before = await snapshot();
    const body = {
      remove_id: b.id,
      person: { last_name: 'Lee', metadata: { occupation: 'Baker', notes: 'A\n\nB' } },
    };
    await join(tree, viewer, 'member');
    expect((await viewer('POST', `${base}/persons/${a.id}/merge`, body)).status).toBe(403);
    const merged = await owner('POST', `${base}/persons/${a.id}/merge`, body);
    expect(merged.status).toBe(200);

    const [people, links, memories, places, media] = await snapshot();
    expect(people.map((p: any) => p.id)).not.toContain(b.id);
    expect(people.find((p: any) => p.id === a.id)).toMatchObject({
      last_name: 'Lee',
      date_of_birth: '1950',
      metadata: { notes: 'A\n\nB', occupation: 'Baker' },
    });
    expect(people.find((p: any) => p.id === pet.id).metadata.owner_id).toBe(a.id);
    const ends = links.map((r: any) => [r.person_a_id, r.person_b_id].sort().join());
    const want = [mum, dad, bob, kid1, kid2].map((x) => [x.id, a.id].sort().join());
    expect(ends.sort()).toEqual(want.sort());
    expect(links.find((r: any) => r.type === 'spouse').metadata).toEqual({ date: '1970' });
    expect(memories.map((m: any) => m.person_ids)).toEqual([[a.id], [a.id]]);
    expect(places[0].residences[0].person_id).toBe(a.id);
    expect(media[0].person_id).toBe(a.id);
    expect((await owner('POST', `${base}/persons/${b.id}/restore`)).status).toBe(409);
    const latest = (await owner('GET', `${base}/persons/${a.id}/history`)).data[0];
    expect(latest).toMatchObject({ action: 'merged', merge_id: merged.data.id });
    expect((await owner('GET', `${base}/updates`)).data[0].kind).toBe('merged');

    expect((await owner('DELETE', `${base}/merges/${merged.data.id}`)).status).toBe(200);
    expect(await snapshot()).toEqual(before);
    expect((await owner('DELETE', `${base}/merges/${merged.data.id}`)).status).toBe(404);
    // Edits made after a merge outlive undoing it.
    const again = (await owner('POST', `${base}/persons/${a.id}/merge`, body)).data.id;
    await owner('PUT', `${base}/persons/${a.id}`, { last_name: 'Edited' });
    await owner('DELETE', `${base}/merges/${again}`);
    const now = (await owner('GET', `/api/persons/${a.id}`)).data;
    expect([now.last_name, now.metadata]).toEqual(['Edited', { notes: 'A' }]);
  });

  test('merges that would lose or corrupt something are refused', async () => {
    const tree = await newTree(owner);
    const base = `/api/trees/${tree}`;
    const names = ['A', 'B', 'P1', 'P2', 'P3', 'P4', 'Kid', 'C'];
    const [a, b, p1, p2, p3, p4, kid, c] = await Promise.all(names.map((n) => add(tree, n)));
    const pet = await add(tree, 'Rex', { metadata: { species: 'Dog' } });
    for (const [p, k] of [
      [p1, a],
      [p2, a],
      [p3, b],
      [p4, b],
      [a, kid],
    ])
      await relate(tree, p, k, 'child');
    const merge = (keep: any, remove: any, who = owner) =>
      who('POST', `${base}/persons/${keep.id}/merge`, { remove_id: remove.id });
    expect((await merge(a, b)).status).toBe(409);
    expect((await owner('GET', `${base}/relationships`)).data).toHaveLength(5);
    expect((await merge(p1, kid)).status).toBe(400);
    expect((await merge(kid, p1)).status).toBe(400);
    expect((await merge(a, a)).status).toBe(400);
    expect((await merge(a, pet)).status).toBe(400);
    const elsewhere = {
      id: (await owner('POST', `/api/trees/${await newTree(owner)}/persons`, { first_name: 'X' }))
        .data.id,
    };
    expect((await merge(a, elsewhere)).status).toBe(400);
    // Merging the parents first makes it possible.
    expect((await merge(p1, p3)).status).toBe(200);
    expect((await merge(p2, p4)).status).toBe(200);
    const first = await merge(a, b);
    expect(first.status).toBe(200);
    expect((await owner('GET', `${base}/relationships`)).data).toHaveLength(3);
    await merge(c, a);
    expect((await owner('DELETE', `${base}/merges/${first.data.id}`)).status).toBe(409);

    expect(
      (await owner('POST', `${base}/distinct`, { person_a_id: p2.id, person_b_id: p1.id })).status,
    ).toBe(200);
    await owner('POST', `${base}/distinct`, { person_a_id: p1.id, person_b_id: p2.id });
    expect((await owner('GET', `${base}/distinct`)).data).toHaveLength(1);
  });

  test('updates say who added what, to members only', async () => {
    const tree = await newTree(owner);
    const base = `/api/trees/${tree}`;
    await join(tree, editor, 'admin');
    const people = [];
    for (const name of ['A', 'B', 'C', 'D']) people.push(await add(tree, name));
    await editor('POST', `${base}/memories`, { title: 'Wedding day' });
    await editor('POST', `${base}/places`, { name: 'Farm' });
    const { data } = await editor('GET', `${base}/updates`);
    expect(data.map((u: any) => [u.kind, u.author, u.count])).toEqual([
      ['place', 'editor', 1],
      ['memory', 'editor', 1],
      ['person', 'owner', 4],
    ]);
    expect(data[2]).toMatchObject({ total: 4, names: ['A', 'B', 'C'], target: people[3].id });
    await owner('DELETE', `${base}/persons/${people[3].id}`);
    expect((await owner('GET', `${base}/updates`)).data[3].count).toBe(3);
    await owner('PUT', base, { is_public: true });
    expect((await nobody('GET', `${base}/updates`)).status).toBe(401);
    expect((await stranger('GET', `${base}/updates`)).status).toBe(403);
  });

  test('backup and restore keep everything', async () => {
    const tree = await newTree(owner);
    const base = `/api/trees/${tree}`;
    const [a, b] = [await add(tree, 'A', { metadata: { notes: 'n' } }), await add(tree, 'B')];
    await relate(tree, a, b, 'child');
    const form = new FormData();
    form.append('file', new File(['pixels'], 'a.png', { type: 'image/png' }));
    form.append('person_id', a.id);
    const media = (await owner('POST', `${base}/media`, form)).data;
    await owner('PUT', `${base}/persons/${a.id}`, { avatar_url: `/api/media/${media.id}` });
    await owner('POST', `${base}/memories`, { title: 'M', person_ids: [a.id], pinned: true });
    await owner('POST', `${base}/places`, { name: 'P', residences: [{ person_id: b.id }] });
    await owner('PUT', `${base}/layout`, {
      layout_mode: 'FREE',
      node_positions: { [a.id]: { x: 1, y: 2 } },
    });

    const backup = (await owner('GET', `${base}/backup`)).data;
    const copy = (await stranger('POST', '/api/trees/restore', backup)).data.id;
    expect(copy).toBeString();
    const get = async (path: string) => (await stranger('GET', `/api/trees/${copy}${path}`)).data;
    const people = await get('/persons');
    const [a2, b2] = ['A', 'B'].map((n) => people.find((p: any) => p.first_name === n));
    expect(a2.id).not.toBe(a.id);
    expect(a2.metadata).toEqual({ notes: 'n' });
    expect((await stranger('GET', a2.avatar_url)).data).toBe('pixels');
    expect((await get('/relationships'))[0]).toMatchObject({
      person_a_id: a2.id,
      person_b_id: b2.id,
      type: 'child',
    });
    expect((await get('/memories'))[0]).toMatchObject({ person_ids: [a2.id], pinned: true });
    expect((await get('/places'))[0].residences[0].person_id).toBe(b2.id);
    expect((await get('/layout')).layouts.FREE).toEqual({ [a2.id]: { x: 1, y: 2 } });

    expect((await owner('POST', '/api/trees/restore', { nope: 1 })).status).toBe(400);
    const count = async () => (await owner('GET', '/api/trees')).data.owned.length;
    const n = await count();
    backup.relationships[0].person_a_id = crypto.randomUUID();
    expect((await owner('POST', '/api/trees/restore', backup)).status).toBe(400);
    expect(await count()).toBe(n);
  });

  test('a guest who signs up keeps their tree', async () => {
    const guestToken = (await nobody('POST', '/api/auth/sign-in/anonymous', {})).data.token;
    const guest = client(guestToken);
    const tree = await newTree(guest);
    const user = await signUp('former-guest', guestToken);
    expect((await user('GET', `/api/trees/${tree}`)).data.user_role).toBe('owner');
  });

  test('the dashboard list counts people and members', async () => {
    const tree = await newTree(owner);
    await add(tree, 'A');
    await join(tree, viewer, 'member');
    const row = (await viewer('GET', '/api/trees')).data.shared.find((t: any) => t.id === tree);
    expect(row).toMatchObject({ person_count: 1, member_count: 2, user_role: 'member' });
  });

  test('bad input is a 4xx, not a crash', async () => {
    const tree = await newTree(owner);
    expect((await owner('PUT', `/api/trees/${tree}/persons/not-a-uuid`, { bio: 'x' })).status).toBe(
      404,
    );
    expect((await owner('GET', '/api/trees/none')).status).toBe(404);
    expect((await owner('GET', '/api/media/none')).status).toBe(404);
    expect((await owner('POST', '/api/trees', {})).status).toBe(400);
    expect((await owner('GET', '/nope')).status).toBe(404);
  });
});

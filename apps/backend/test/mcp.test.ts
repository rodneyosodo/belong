import { describe, expect, test } from 'bun:test';
import { gunzipSync } from 'node:zlib';

import { app } from '../src/app';
import { auth, getSessionCached, sessionCacheKey } from '../src/lib/auth';
import { normalizeDate } from '../src/lib/dates';
import { findDuplicates } from '../src/lib/duplicates';
import { Family } from '../src/lib/family';
import { fromGedcomDate, parseGedcom, toGedcom, toGedcomDate } from '../src/lib/gedcom';
import type { Person, Relationship } from '../src/lib/types';

const post = async (path: string, body: unknown) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

describe('MCP protocol', () => {
  test('initialize advertises the Belong server and tools capability', async () => {
    const response = await post('/mcp', {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'test', version: '1.0' },
      },
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.result.serverInfo.name).toBe('belong');
    expect(body.result.capabilities.tools).toBeDefined();
    expect(body.result.protocolVersion).toBe('2025-03-26');
  });

  test('tools/list exposes the UI feature set', async () => {
    const response = await post('/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const body = await response.json();
    const names = body.result.tools.map((tool: { name: string }) => tool.name);
    expect(names.length).toBeGreaterThanOrEqual(90);
    for (const expected of [
      'auth_sign_in',
      'api_key_create',
      'api_key_list',
      'api_key_update',
      'api_key_delete',
      'tree_create',
      'tree_import_gedcom',
      'tree_export_gedcom',
      'tree_restore_backup',
      'tree_revisions',
      'tree_revision_get',
      'tree_revision_restore',
      'tree_audit_log',
      'person_create',
      'person_merge',
      'relationship_create',
      'memory_create',
      'place_create',
      'media_upload',
      'field_create',
      'source_create',
      'invite_link_create',
      'message_send',
      'organization_update_member_role',
    ]) {
      expect(names).toContain(expected);
    }
  });

  test('large responses are gzipped for slow connections', async () => {
    const response = await app.handle(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'accept-encoding': 'gzip' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'tools/list' }),
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-encoding')).toBe('gzip');
    expect(response.headers.get('vary')).toContain('Accept-Encoding');
    const raw = gunzipSync(new Uint8Array(await response.arrayBuffer())).toString('utf8');
    const body = JSON.parse(raw);
    expect(body.result.tools.length).toBeGreaterThanOrEqual(90);
  });

  test('notifications are accepted without a response body', async () => {
    const response = await post('/mcp', {
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    });
    expect(response.status).toBe(202);
    expect(await response.text()).toBe('');
  });

  test('an unknown tool is an invalid-params error', async () => {
    const response = await post('/mcp', {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'not_a_tool', arguments: {} },
    });
    const body = await response.json();
    expect(body.error.code).toBe(-32602);
  });

  test('tool validation errors are returned as isError results', async () => {
    const response = await post('/mcp', {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'person_update', arguments: { tree_id: 't', person_id: 'p' } },
    });
    const body = await response.json();
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain('Provide at least one field');
  });

  test('GET /mcp explains that the server is stateless', async () => {
    const response = await app.handle(new Request('http://localhost/mcp'));
    expect(response.status).toBe(405);
  });

  test('the web root accepts MCP POSTs and still serves GETs', async () => {
    const rpc = await app.handle(
      new Request('http://localhost/', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'ping' }),
      }),
    );
    expect(rpc.status).toBe(200);
    expect((await rpc.json()).result).toEqual({});
    const root = await app.handle(new Request('http://localhost/'));
    expect(await root.text()).toBe('Belong API');
  });
});

describe('GEDCOM round-trip', () => {
  test('parses and exports people and relationships', () => {
    const source = `0 HEAD
1 GEDC
2 VERS 7.0
0 @I1@ INDI
1 NAME Alice /Smith/
1 SEX F
1 BIRT
2 DATE 2 JAN 1950
2 PLAC Nairobi
1 NOTE A note
0 @I2@ INDI
1 NAME Bob /Smith/
1 SEX M
1 BIRT
2 DATE 1975
0 @F1@ FAM
1 WIFE @I1@
1 CHIL @I2@
0 TRLR
`;
    const parsed = parseGedcom(source);
    expect(parsed.persons).toHaveLength(2);
    expect(parsed.persons[0].first_name).toBe('Alice');
    expect(parsed.persons[0].metadata.birth_place).toBe('Nairobi');
    expect(parsed.relationships).toHaveLength(1);
    expect(parsed.relationships[0].type).toBe('child');

    const persons: Person[] = parsed.persons.map((person, index) => ({
      id: `00000000-0000-4000-8000-00000000000${index + 1}`,
      tree_id: 'tree',
      first_name: person.first_name,
      last_name: person.last_name,
      gender: person.gender,
      date_of_birth: person.date_of_birth,
      date_of_death: person.date_of_death,
      bio: '',
      avatar_url: '',
      is_deceased: person.is_deceased,
      metadata: person.metadata,
      created_at: '',
      updated_at: '',
    }));
    const relationships: Relationship[] = parsed.relationships.map((rel) => ({
      id: `10000000-0000-4000-8000-00000000000${rel.person_a_id + 1}`,
      tree_id: 'tree',
      person_a_id: persons[rel.person_a_id].id,
      person_b_id: persons[rel.person_b_id].id,
      type: rel.type,
      metadata: rel.metadata ?? {},
      created_at: '',
    }));
    const exported = toGedcom(persons, relationships, '7.0');
    expect(exported).toContain('1 NAME Alice /Smith/');
    expect(exported).toContain('1 NAME Bob /Smith/');
    expect(exported).toContain('0 @F1@ FAM');
    const reparsed = parseGedcom(exported);
    expect(reparsed.persons).toHaveLength(2);
    expect(reparsed.relationships).toHaveLength(1);
  });
});

function person(
  id: string,
  first_name: string,
  last_name: string,
  extra: Partial<Person> = {},
): Person {
  return {
    id,
    tree_id: 'tree',
    first_name,
    last_name,
    gender: '',
    date_of_birth: '',
    date_of_death: '',
    bio: '',
    avatar_url: '',
    is_deceased: false,
    metadata: {},
    created_at: '',
    updated_at: '',
    ...extra,
  };
}

function relationship(
  id: string,
  a: string,
  b: string,
  type: string,
  metadata: Record<string, unknown> = {},
): Relationship {
  return {
    id,
    tree_id: 'tree',
    person_a_id: a,
    person_b_id: b,
    type,
    metadata,
    created_at: '',
  };
}

const P1 = '00000000-0000-4000-8000-000000000001';
const P2 = '00000000-0000-4000-8000-000000000002';
const P3 = '00000000-0000-4000-8000-000000000003';

describe('MCP security and schema', () => {
  test('API key requests bypass the session cache', () => {
    const headers = new Headers({
      authorization: 'Basic shared',
      'x-api-key': 'belong_key_a',
    });
    expect(sessionCacheKey(headers)).toBe('');
    expect(
      sessionCacheKey(
        new Headers({
          authorization: 'Bearer belong_key_b',
        }),
      ),
    ).toBe('');
    expect(sessionCacheKey(new Headers({ authorization: 'Bearer session-token' }))).toContain(
      'authorization:',
    );
  });

  test('different API keys never share a cached session identity', async () => {
    const original = auth.api.getSession;
    const calls: string[] = [];
    auth.api.getSession = (async ({ headers }: { headers: Headers }) => {
      const key = headers.get('x-api-key') ?? headers.get('authorization') ?? '';
      calls.push(key);
      return {
        user: { id: key },
        session: { expiresAt: new Date(Date.now() + 60_000).toISOString() },
      } as any;
    }) as typeof auth.api.getSession;
    try {
      const first = new Headers({ authorization: 'Basic shared', 'x-api-key': 'belong_a' });
      const second = new Headers({ authorization: 'Basic shared', 'x-api-key': 'belong_b' });
      expect((await getSessionCached(first))?.user.id).toBe('belong_a');
      expect((await getSessionCached(second))?.user.id).toBe('belong_b');
      expect(calls).toEqual(['belong_a', 'belong_b']);

      const bearer = new Headers({ authorization: 'Bearer belong_c' });
      await getSessionCached(bearer);
      await getSessionCached(bearer);
      expect(calls.filter((key) => key === 'Bearer belong_c')).toHaveLength(2);
    } finally {
      auth.api.getSession = original;
    }
  });

  test('rejects wrongly typed tool arguments before dispatch', async () => {
    const response = await post('/mcp', {
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: {
        name: 'tree_import_gedcom',
        arguments: { gedcom: '0 TRLR\n', dry_run: 'true' },
      },
    });
    const body = await response.json();
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain('dry_run must be boolean');
  });

  test('rejects dot-segment ids before building internal paths', async () => {
    const response = await post('/mcp', {
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: {
        name: 'person_delete',
        arguments: { tree_id: 'tree-id', person_id: '..' },
      },
    });
    const body = await response.json();
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain('Invalid id or token');
  });

  test('api_key_update schema allows null expiry', async () => {
    const response = await post('/mcp', { jsonrpc: '2.0', id: 12, method: 'tools/list' });
    const body = await response.json();
    const tool = body.result.tools.find((t: { name: string }) => t.name === 'api_key_update');
    expect(tool.inputSchema.properties.expires_in_days.type).toEqual(['number', 'null']);
  });

  test('CORS preflight allows MCP headers', async () => {
    const response = await app.handle(
      new Request('http://localhost/mcp', {
        method: 'OPTIONS',
        headers: {
          origin: 'http://localhost:5091',
          'access-control-request-method': 'POST',
          'access-control-request-headers': 'x-api-key, mcp-protocol-version',
        },
      }),
    );
    const allowed = response.headers.get('access-control-allow-headers')?.toLowerCase() ?? '';
    expect(allowed).toContain('x-api-key');
    expect(allowed).toContain('mcp-protocol-version');
  });
});

describe('GEDCOM review regressions', () => {
  const base = () => [
    person(P1, 'Alice', 'Jones', {
      metadata: { maiden_name: 'Brown', contact: 'alice@example.test' },
    }),
    person(P2, 'Bob', 'Jones', { date_of_birth: '1950', gender: 'male' }),
    person(P3, 'Carol', 'Jones', { gender: 'female' }),
  ];

  test('preserves maiden name and contact in both versions', () => {
    for (const version of ['7.0', '5.5.1'] as const) {
      const exported = toGedcom(base(), [], version);
      const parsed = parseGedcom(exported);
      expect(parsed.persons[0].metadata.maiden_name).toBe('Brown');
      expect(parsed.persons[0].metadata.contact).toBe('alice@example.test');
    }
  });

  test('preserves before/after qualifiers on decades', () => {
    expect(toGedcomDate('before 1940s')).toBe('BEF 1940');
    expect(toGedcomDate('after 1940s')).toBe('AFT 1949');
    expect(fromGedcomDate('BEF 1940')).toBe('before 1940');
    expect(fromGedcomDate('AFT 1949')).toBe('after 1949');
    expect(normalizeDate('circa 1900')).toBe('c. 1900');
  });

  test('resolves shared NOTE records on sources and citations', () => {
    const text = `0 HEAD
1 GEDC
2 VERS 7.0
0 @N1@ NOTE Source note text
0 @N2@ NOTE Citation note text
0 @S1@ SOUR
1 TITL A record
1 NOTE @N1@
0 @I1@ INDI
1 NAME Alice /Jones/
1 SOUR @S1@
2 NOTE @N2@
0 TRLR
`;
    const parsed = parseGedcom(text);
    expect(parsed.persons[0].sources?.[0].note).toContain('Source note text');
    expect(parsed.persons[0].sources?.[0].note).toContain('Citation note text');
  });

  test('uses the correct parent tag for single-parent adoption', () => {
    const text = `0 HEAD
1 GEDC
2 VERS 7.0
0 @I1@ INDI
1 NAME Father /One/
1 SEX M
0 @I2@ INDI
1 NAME Child /One/
0 @F1@ FAM
1 HUSB @I1@
1 CHIL @I2@
2 _FREL Adopted
0 TRLR
`;
    const parsed = parseGedcom(text);
    expect(parsed.relationships.find((r) => r.type === 'adopted')).toBeDefined();
  });

  test('preserves explicit sibling and half-sibling links', () => {
    for (const version of ['7.0', '5.5.1'] as const) {
      const exported = toGedcom(
        base(),
        [relationship('r1', P1, P2, 'sibling'), relationship('r2', P2, P3, 'half-sibling')],
        version,
      );
      const parsed = parseGedcom(exported);
      expect(parsed.relationships.map((r) => r.type).sort()).toEqual(['half-sibling', 'sibling']);
    }
  });

  test('does not invent a spouse for co-parents, and preserves partner metadata', () => {
    const sharedParents = [
      relationship('r1', P1, P3, 'child'),
      relationship('r2', P2, P3, 'child'),
    ];
    const parsedCoParents = parseGedcom(toGedcom(base(), sharedParents, '7.0'));
    expect(parsedCoParents.relationships.some((r) => r.type === 'spouse')).toBe(false);

    const partner = relationship('r3', P1, P2, 'spouse', {
      status: 'partner',
      date: '1990-05-01',
      place: 'Nairobi',
    });
    for (const version of ['7.0', '5.5.1'] as const) {
      const parsed = parseGedcom(toGedcom(base(), [partner], version));
      const spouse = parsed.relationships.find((r) => r.type === 'spouse');
      expect(spouse?.metadata).toEqual({
        date: '1990-05-01',
        place: 'Nairobi',
        status: 'partner',
      });
    }
  });
});

describe('family, duplicates and dates review regressions', () => {
  test('declared sibling links extend indirect kinship both ways', () => {
    const family = new Family(
      [
        person(P1, 'Alice', 'A', { gender: 'male' }),
        person(P2, 'Bob', 'B', { gender: 'male' }),
        person(P3, 'Carol', 'C', { gender: 'male' }),
      ],
      [relationship('r1', P1, P2, 'sibling'), relationship('r2', P2, P3, 'child')],
    );
    expect(family.kinship(P1, P3)).toBe('nephew');
    expect(family.kinship(P3, P1)).toBe('uncle');
  });

  test('duplicate candidates handle edits near the start of a name', () => {
    const pairs = (people: Person[]) => {
      const found = findDuplicates(new Family(people, []), new Set<string>());
      return found.map((d) => [d.a.id, d.b.id].join());
    };
    expect(
      pairs([
        person(P1, 'John', 'Smith', { date_of_birth: '1950' }),
        person(P2, 'Jhon', 'Smith', { date_of_birth: '1950' }),
      ]),
    ).toContain(`${P1},${P2}`);
  });

  test('date conflicts are symmetric', () => {
    const a = person(P1, 'John', 'Smith', { date_of_birth: '1950-01' });
    const b = person(P2, 'Jonh', 'Smith', { date_of_birth: '1950-02-01' });
    const forward = findDuplicates(new Family([a, b], []), new Set()).length;
    const reversed = findDuplicates(new Family([b, a], []), new Set()).length;
    expect(forward).toBe(reversed);
  });

  test('circa dates parse correctly', () => {
    expect(normalizeDate('circa 1900')).toBe('c. 1900');
    expect(toGedcomDate('circa 1900')).toBe('ABT 1900');
  });
});

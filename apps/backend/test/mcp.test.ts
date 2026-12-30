import { describe, expect, test } from 'bun:test';

import { app } from '../src/app';
import { parseGedcom, toGedcom } from '../src/lib/gedcom';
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

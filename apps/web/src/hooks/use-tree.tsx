import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';

import { useHistory } from '@/hooks/use-history';
import {
  layoutApi,
  mediaApi,
  memoryApi,
  mergeApi,
  personApi,
  placeApi,
  relationshipApi,
  treeApi,
  type Media,
  type Memory,
  type Person,
  type Place,
  type Relationship,
  type Tree,
} from '@/lib/api';
import { Family, isPet, nameOf } from '@/lib/family';
import { autoLayout, placeMissing, type LayoutMode, type Positions } from '@/lib/layout';

type Data = {
  tree: Tree;
  persons: Person[];
  relationships: Relationship[];
  memories: Memory[];
  places: Place[];
  media: Media[];
  mode: LayoutMode;
  saved: Positions;
};

export type NewRelation = { person_a_id: string; person_b_id: string; type: string };

export const errorText = (err: unknown) =>
  err instanceof Error ? err.message : 'Something went wrong';

function useTreeState(treeId: string) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const history = useHistory();
  const dataRef = useRef(data);
  dataRef.current = data;

  const load = useCallback(async () => {
    const [tree, persons, relationships, memories, places, media, layout] = await Promise.all([
      treeApi.get(treeId),
      personApi.list(treeId),
      relationshipApi.list(treeId),
      memoryApi.list(treeId),
      placeApi.list(treeId),
      mediaApi.list(treeId),
      layoutApi.get(treeId),
    ]);
    setData({
      tree,
      persons,
      relationships,
      memories,
      places,
      media,
      mode: layout.layout_mode,
      saved: layout.layouts.FREE ?? {},
    });
  }, [treeId]);

  useEffect(() => {
    setData(null);
    setError(null);
    load().catch((err) => setError(errorText(err)));
  }, [load]);

  const merge = useCallback(
    (change: (d: Data) => Partial<Data>) => setData((d) => d && { ...d, ...change(d) }),
    [],
  );

  const refreshPeople = useCallback(async () => {
    const [persons, relationships, memories, places, media] = await Promise.all([
      personApi.list(treeId),
      relationshipApi.list(treeId),
      memoryApi.list(treeId),
      placeApi.list(treeId),
      mediaApi.list(treeId),
    ]);
    merge(() => ({ persons, relationships, memories, places, media }));
    window.dispatchEvent(new Event('trees-changed'));
  }, [treeId, merge]);

  // Pick up what relatives changed while this tab was in the background.
  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden && dataRef.current) refreshPeople().catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refreshPeople]);

  /** Runs a change that can be undone. Failures are shown, never swallowed. */
  const change = useCallback(
    async (description: string, redo: () => Promise<unknown>, undo: () => Promise<unknown>) => {
      try {
        await redo();
        history.push({
          description,
          undo: async () => void (await undo()),
          redo: async () => void (await redo()),
        });
        return true;
      } catch (err) {
        toast.error(errorText(err));
        return false;
      } finally {
        await refreshPeople().catch(() => {});
      }
    },
    [history, refreshPeople],
  );

  const step = useCallback(
    async (direction: 'undo' | 'redo') => {
      try {
        await history[direction]();
      } catch (err) {
        toast.error(errorText(err));
      }
      await refreshPeople().catch(() => {});
    },
    [history, refreshPeople],
  );

  const actions = useMemo(() => {
    const replacePerson = (p: Person) =>
      merge((d) => ({ persons: d.persons.map((x) => (x.id === p.id ? p : x)) }));

    return {
      /** Adds a person together with their connections; returns the new id. */
      async addPerson(person: Partial<Person>, relate: (id: string) => NewRelation[]) {
        let id = '';
        const ok = await change(
          `Add ${person.first_name || 'person'}`,
          async () => {
            if (id) return personApi.restore(treeId, id);
            const created = await personApi.create(treeId, person);
            try {
              for (const r of relate(created.id)) await relationshipApi.create(treeId, r);
            } catch (err) {
              await personApi.delete(treeId, created.id);
              throw err;
            }
            id = created.id;
          },
          () => personApi.delete(treeId, id),
        );
        return ok ? id : null;
      },

      async updatePerson(id: string, next: Partial<Person>) {
        const before = dataRef.current?.persons.find((p) => p.id === id);
        if (!before) return;
        const previous: Partial<Person> = {};
        for (const key of Object.keys(next) as (keyof Person)[]) {
          if (key === 'metadata') {
            // The server merges metadata, so a key that didn't exist is restored as empty.
            previous.metadata = Object.fromEntries(
              Object.keys(next.metadata!).map((k) => [k, before.metadata[k] ?? '']),
            );
          } else (previous as Record<string, unknown>)[key] = before[key];
        }
        const save = async (values: Partial<Person>) =>
          replacePerson(await personApi.update(treeId, id, values));
        try {
          await save(next);
          history.push({
            description: `Edit ${nameOf(before)}`,
            undo: () => save(previous),
            redo: () => save(next),
          });
        } catch (err) {
          toast.error(errorText(err));
        }
      },

      deletePerson: (p: Person) =>
        change(
          `Delete ${nameOf(p)}`,
          () => personApi.delete(treeId, p.id),
          () => personApi.restore(treeId, p.id),
        ),

      /** Someone removed earlier, possibly by a relative. */
      restorePerson: (id: string) =>
        change(
          'Restore person',
          () => personApi.restore(treeId, id),
          () => personApi.delete(treeId, id),
        ),

      /** Folds `remove` into `keep`, setting the given fields on the person that stays. */
      mergePeople(keep: Person, remove: Person, fields: Partial<Person>) {
        let id = '';
        return change(
          `Merge ${nameOf(remove)}`,
          async () => {
            id = (await mergeApi.merge(treeId, keep.id, remove.id, fields)).id;
          },
          () => mergeApi.undo(treeId, id),
        );
      },

      async undoMerge(id: string) {
        try {
          await mergeApi.undo(treeId, id);
          toast.success('Merge undone');
        } catch (err) {
          toast.error(errorText(err));
        }
        await refreshPeople().catch(() => {});
      },

      connect(relations: NewRelation[]) {
        const ids: string[] = [];
        return change(
          'Connect',
          async () => {
            if (ids.length > 0) {
              for (const id of ids) await relationshipApi.restore(treeId, id);
              return;
            }
            for (const r of relations) ids.push((await relationshipApi.create(treeId, r)).id);
          },
          async () => {
            for (const id of ids) await relationshipApi.delete(treeId, id);
          },
        );
      },

      disconnect: (id: string) =>
        change(
          'Remove connection',
          () => relationshipApi.delete(treeId, id),
          () => relationshipApi.restore(treeId, id),
        ),

      /** Birth, adopted, step: the server keeps the kind fixed, so the connection is replaced. */
      setKind(r: Relationship, type: string) {
        let id = '';
        return change(
          'Change connection',
          async () => {
            await relationshipApi.delete(treeId, r.id);
            try {
              if (id) await relationshipApi.restore(treeId, id);
              else {
                const { person_a_id, person_b_id, metadata } = r;
                id = (
                  await relationshipApi.create(treeId, {
                    person_a_id,
                    person_b_id,
                    type,
                    metadata,
                  })
                ).id;
              }
            } catch (err) {
              await relationshipApi.restore(treeId, r.id);
              throw err;
            }
          },
          async () => {
            await relationshipApi.delete(treeId, id);
            try {
              await relationshipApi.restore(treeId, r.id);
            } catch (err) {
              await relationshipApi.restore(treeId, id);
              throw err;
            }
          },
        );
      },

      updateRelationship(r: Relationship, metadata: Record<string, string>) {
        const before = Object.fromEntries(
          Object.keys(metadata).map((k) => [k, r.metadata[k] ?? '']),
        );
        return change(
          'Edit relationship',
          () => relationshipApi.update(treeId, r.id, metadata),
          () => relationshipApi.update(treeId, r.id, before),
        );
      },

      setLayout(mode: LayoutMode, positions?: Positions) {
        merge((d) => ({ mode, saved: positions ?? d.saved }));
        const saved = positions ?? dataRef.current?.saved ?? {};
        layoutApi
          .save(treeId, { layout_mode: mode, node_positions: mode === 'FREE' ? saved : {} })
          .catch((err) => toast.error(errorText(err)));
      },

      async refreshMemories() {
        const [memories, media] = await Promise.all([
          memoryApi.list(treeId),
          mediaApi.list(treeId),
        ]);
        merge(() => ({ memories, media }));
      },
      async refreshPlaces() {
        const places = await placeApi.list(treeId);
        merge(() => ({ places }));
      },
      setTree: (tree: Tree) => merge(() => ({ tree })),
    };
  }, [treeId, change, merge, history, refreshPeople]);

  const family = useMemo(
    () => new Family(data?.persons ?? [], data?.relationships ?? []),
    [data?.persons, data?.relationships],
  );
  const mode = data?.mode ?? 'TB';
  const saved = data?.saved;
  const positions = useMemo<Positions>(
    () => (mode === 'FREE' ? placeMissing(family, { ...saved }) : autoLayout(family, mode)),
    [family, mode, saved],
  );

  const role = data?.tree.user_role;
  return {
    treeId,
    ...data,
    data,
    error,
    family,
    mode,
    positions,
    people: useMemo(() => family.persons.filter((p) => !isPet(p)), [family]),
    memories: data?.memories ?? [],
    places: data?.places ?? [],
    media: data?.media ?? [],
    canEdit: role === 'owner' || role === 'admin',
    isMember: !!role && role !== 'public',
    history,
    undo: useCallback(() => step('undo'), [step]),
    redo: useCallback(() => step('redo'), [step]),
    ...actions,
  };
}

export type TreeState = ReturnType<typeof useTreeState>;
const TreeContext = createContext<TreeState | null>(null);

export function TreeProvider({ treeId, children }: { treeId: string; children: React.ReactNode }) {
  return <TreeContext value={useTreeState(treeId)}>{children}</TreeContext>;
}

export function useTree() {
  const tree = useContext(TreeContext);
  if (!tree) throw new Error('useTree must be used inside TreeProvider');
  return tree;
}

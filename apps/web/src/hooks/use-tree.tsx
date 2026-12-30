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

import { useHistory, type HistoryEntry } from '@/hooks/use-history';
import {
  combinedApi,
  fieldApi,
  layoutApi,
  mediaApi,
  memoryApi,
  mergeApi,
  personApi,
  placeApi,
  relationshipApi,
  sourceApi,
  treeApi,
  type Media,
  type Memory,
  type Person,
  type Place,
  type Relationship,
  type Source,
  type Tree,
  type TreeField,
} from '@/lib/api';
import { Family, isPet, nameOf } from '@/lib/family';
import { autoLayout, placeMissing, type LayoutMode, type Positions } from '@/lib/layout';
import {
  applyPersonPatch,
  applyRelationshipPatch,
  makePerson,
  makeRelationship,
  previousMetadata,
  previousPersonPatch,
  revertPersonPatch,
  revertRelationshipPatch,
  type NewRelation,
} from '@/lib/tree-state';

export type { NewRelation };

type Data = {
  tree: Tree;
  persons: Person[];
  relationships: Relationship[];
  memories: Memory[];
  places: Place[];
  media: Media[];
  fields: TreeField[];
  sources: Source[];
  mode: LayoutMode;
  saved: Positions;
};

export const errorText = (err: unknown) =>
  err instanceof Error ? err.message : 'Something went wrong';

type LocalStep = { apply: () => void; revert: () => void; save: () => Promise<unknown> };

type OptimisticChange = {
  description: string;
  apply: () => void;
  revert: () => void;
  save: () => Promise<unknown>;
  undo: () => LocalStep;
  redo: () => LocalStep;
};

function useTreeState(treeId: string) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const history = useHistory();
  const dataRef = useRef<Data | null>(null);
  const pendingRef = useRef(0);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const refreshRef = useRef(0);

  /** Applies a local change at once; `dataRef` stays current for back-to-back clicks. */
  const commit = useCallback((change: (d: Data) => Data) => {
    const current = dataRef.current;
    if (!current) return;
    const next = change(current);
    if (next === current) return;
    dataRef.current = next;
    setData(next);
  }, []);
  const merge = useCallback(
    (change: (d: Data) => Partial<Data>) => commit((d) => ({ ...d, ...change(d) })),
    [commit],
  );

  /** Writes go out in the order they happened, so a fast undo can't overtake its add. */
  const enqueue = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    pendingRef.current++;
    const run = queueRef.current.then(task, task);
    queueRef.current = run.then(
      () => undefined,
      () => undefined,
    );
    return run.finally(() => {
      pendingRef.current--;
    });
  }, []);

  const load = useCallback(async () => {
    const tree = await treeApi.get(treeId, { stats: false });
    if (tree.kind === 'combined') {
      const combined = await combinedApi.get(treeId);
      const next = {
        tree: combined.tree,
        persons: combined.persons,
        relationships: combined.relationships,
        memories: combined.memories,
        places: combined.places,
        media: combined.media,
        fields: combined.fields,
        sources: combined.sources,
        mode: combined.layout.layout_mode,
        saved: combined.layout.layouts.FREE ?? {},
      };
      dataRef.current = next;
      setData(next);
      return;
    }
    const [persons, relationships, memories, places, media, fields, sources, layout] =
      await Promise.all([
        personApi.list(treeId),
        relationshipApi.list(treeId),
        memoryApi.list(treeId),
        placeApi.list(treeId),
        mediaApi.list(treeId),
        fieldApi.list(treeId),
        sourceApi.list(treeId),
        layoutApi.get(treeId),
      ]);
    const next = {
      tree,
      persons,
      relationships,
      memories,
      places,
      media,
      fields,
      sources,
      mode: layout.layout_mode,
      saved: layout.layouts.FREE ?? {},
    };
    dataRef.current = next;
    setData(next);
  }, [treeId]);

  useEffect(() => {
    dataRef.current = null;
    setData(null);
    setError(null);
    load().catch((err) => setError(errorText(err)));
  }, [load]);

  const refreshPeople = useCallback(async () => {
    const seq = ++refreshRef.current;
    if (dataRef.current?.tree.kind === 'combined') {
      const combined = await combinedApi.get(treeId);
      if (seq !== refreshRef.current) return;
      merge(() => ({
        tree: combined.tree,
        persons: combined.persons,
        relationships: combined.relationships,
        memories: combined.memories,
        places: combined.places,
        media: combined.media,
        fields: combined.fields,
        sources: combined.sources,
      }));
      window.dispatchEvent(new Event('trees-changed'));
      return;
    }
    const [persons, relationships, memories, places, media, fields, sources] = await Promise.all([
      personApi.list(treeId),
      relationshipApi.list(treeId),
      memoryApi.list(treeId),
      placeApi.list(treeId),
      mediaApi.list(treeId),
      fieldApi.list(treeId),
      sourceApi.list(treeId),
    ]);
    if (seq !== refreshRef.current) return;
    merge(() => ({ persons, relationships, memories, places, media, fields, sources }));
    window.dispatchEvent(new Event('trees-changed'));
  }, [treeId, merge]);

  /** Refreshes only citations, so optimistic person edits are never overwritten. */
  const refreshSources = useCallback(async () => {
    const sources = await sourceApi.list(treeId);
    merge(() => ({ sources }));
  }, [treeId, merge]);

  // Pick up what relatives changed while this tab was in the background.
  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden && dataRef.current && pendingRef.current === 0)
        refreshPeople().catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refreshPeople]);

  /** Shows a change immediately, queues its save, and keeps it undoable right away. */
  const pushChange = useCallback(
    (change: OptimisticChange) => {
      change.apply();
      const undoStep = change.undo();
      const redoStep = change.redo();
      const entry: HistoryEntry = {
        description: change.description,
        undo: async () => {
          undoStep.apply();
          try {
            await enqueue(undoStep.save);
          } catch (err) {
            undoStep.revert();
            throw err;
          }
        },
        redo: async () => {
          redoStep.apply();
          try {
            await enqueue(redoStep.save);
          } catch (err) {
            redoStep.revert();
            throw err;
          }
        },
      };
      history.push(entry);
      enqueue(change.save).catch((err) => {
        change.revert();
        history.discard(entry);
        toast.error(errorText(err));
      });
    },
    [enqueue, history],
  );

  /** Server-only changes such as a merge, which need a fresh copy of the tree afterwards. */
  const serverChange = useCallback(
    async (description: string, redo: () => Promise<unknown>, undo: () => Promise<unknown>) => {
      try {
        await enqueue(redo);
        history.push({
          description,
          undo: async () => {
            await enqueue(undo);
            await refreshPeople().catch(() => {});
          },
          redo: async () => {
            await enqueue(redo);
            await refreshPeople().catch(() => {});
          },
        });
        await refreshPeople().catch(() => {});
        return true;
      } catch (err) {
        toast.error(errorText(err));
        return false;
      }
    },
    [enqueue, history, refreshPeople],
  );

  const step = useCallback(
    async (direction: 'undo' | 'redo') => {
      try {
        await history[direction]();
      } catch (err) {
        toast.error(errorText(err));
      }
    },
    [history],
  );

  const actions = useMemo(() => {
    const replaceRelationship = (id: string, update: (rel: Relationship) => Relationship) =>
      commit((d) => ({
        ...d,
        relationships: d.relationships.map((rel) => (rel.id === id ? update(rel) : rel)),
      }));

    return {
      /** Adds a person together with their connections; returns the new id at once. */
      async addPerson(person: Partial<Person>, relate: (id: string) => NewRelation[]) {
        const id = crypto.randomUUID();
        const now = new Date().toISOString();
        const created = makePerson(treeId, id, person, now);
        const rows = (relate(id) ?? []).map((rel) =>
          makeRelationship(treeId, crypto.randomUUID(), rel, now),
        );
        const rowIds = new Set(rows.map((rel) => rel.id));
        const show = () =>
          commit((d) => {
            if (d.persons.some((p) => p.id === id)) return d;
            const known = new Set(d.relationships.map((rel) => rel.id));
            return {
              ...d,
              persons: [...d.persons, created],
              relationships: [...d.relationships, ...rows.filter((rel) => !known.has(rel.id))],
            };
          });
        const hide = () => commit((d) => ({ ...d, persons: d.persons.filter((p) => p.id !== id) }));
        const drop = () =>
          commit((d) => ({
            ...d,
            persons: d.persons.filter((p) => p.id !== id),
            relationships: d.relationships.filter((rel) => !rowIds.has(rel.id)),
          }));
        pushChange({
          description: `Add ${person.first_name || 'person'}`,
          apply: show,
          revert: drop,
          save: () =>
            personApi.create(treeId, {
              ...created,
              relationships: rows.map((rel) => ({
                id: rel.id,
                person_a_id: rel.person_a_id,
                person_b_id: rel.person_b_id,
                type: rel.type,
                metadata: rel.metadata,
              })),
            }),
          undo: () => ({
            apply: hide,
            revert: show,
            save: () => personApi.delete(treeId, id),
          }),
          redo: () => ({
            apply: show,
            revert: hide,
            save: () => personApi.restore(treeId, id),
          }),
        });
        return id;
      },

      async updatePerson(id: string, next: Partial<Person>) {
        const before = dataRef.current?.persons.find((p) => p.id === id);
        if (!before) return;
        const previous = previousPersonPatch(before, next);
        const apply = (patch: Partial<Person>) =>
          commit((d) => ({
            ...d,
            persons: d.persons.map((p) => (p.id === id ? applyPersonPatch(p, patch) : p)),
          }));
        const revert = (applied: Partial<Person>, prior: Partial<Person>) =>
          commit((d) => ({
            ...d,
            persons: d.persons.map((p) => (p.id === id ? revertPersonPatch(p, applied, prior) : p)),
          }));
        pushChange({
          description: `Edit ${nameOf(before)}`,
          apply: () => apply(next),
          revert: () => revert(next, previous),
          save: () => personApi.update(treeId, id, next),
          undo: () => ({
            apply: () => apply(previous),
            revert: () => revert(previous, next),
            save: () => personApi.update(treeId, id, previous),
          }),
          redo: () => ({
            apply: () => apply(next),
            revert: () => revert(next, previous),
            save: () => personApi.update(treeId, id, next),
          }),
        });
      },

      async deletePerson(p: Person) {
        const hide = () =>
          commit((d) => ({ ...d, persons: d.persons.filter((x) => x.id !== p.id) }));
        const show = () =>
          commit((d) =>
            d.persons.some((x) => x.id === p.id) ? d : { ...d, persons: [...d.persons, p] },
          );
        pushChange({
          description: `Delete ${nameOf(p)}`,
          apply: hide,
          revert: show,
          save: () => personApi.delete(treeId, p.id),
          undo: () => ({
            apply: show,
            revert: hide,
            save: () => personApi.restore(treeId, p.id),
          }),
          redo: () => ({
            apply: hide,
            revert: show,
            save: () => personApi.delete(treeId, p.id),
          }),
        });
        return true;
      },

      /** Someone removed earlier, possibly by a relative. */
      restorePerson: (id: string) =>
        serverChange(
          'Restore person',
          () => personApi.restore(treeId, id),
          () => personApi.delete(treeId, id),
        ),

      /** Folds `remove` into `keep`, setting the given fields on the person that stays. */
      async mergePeople(keep: Person, remove: Person, fields: Partial<Person>) {
        let id = '';
        return serverChange(
          `Merge ${nameOf(remove)}`,
          async () => {
            id = (await mergeApi.merge(treeId, keep.id, remove.id, fields)).id;
          },
          () => mergeApi.undo(treeId, id),
        );
      },

      async undoMerge(id: string) {
        try {
          await enqueue(() => mergeApi.undo(treeId, id));
          toast.success('Merge undone');
        } catch (err) {
          toast.error(errorText(err));
        }
        await refreshPeople().catch(() => {});
      },

      async connect(relations: NewRelation[]) {
        const now = new Date().toISOString();
        const rows = relations.map((rel) =>
          makeRelationship(treeId, crypto.randomUUID(), rel, now),
        );
        const rowIds = new Set(rows.map((rel) => rel.id));
        const show = () =>
          commit((d) => {
            const known = new Set(d.relationships.map((rel) => rel.id));
            const fresh = rows.filter((rel) => !known.has(rel.id));
            return fresh.length === 0 ? d : { ...d, relationships: [...d.relationships, ...fresh] };
          });
        const hide = () =>
          commit((d) => ({
            ...d,
            relationships: d.relationships.filter((rel) => !rowIds.has(rel.id)),
          }));
        pushChange({
          description: 'Connect',
          apply: show,
          revert: hide,
          save: async () => {
            const created: string[] = [];
            try {
              for (const rel of rows) {
                await relationshipApi.create(treeId, rel);
                created.push(rel.id);
              }
            } catch (err) {
              for (const id of created) await relationshipApi.delete(treeId, id).catch(() => {});
              throw err;
            }
          },
          undo: () => ({
            apply: hide,
            revert: show,
            save: async () => {
              for (const rel of rows) await relationshipApi.delete(treeId, rel.id);
            },
          }),
          redo: () => ({
            apply: show,
            revert: hide,
            save: async () => {
              for (const rel of rows) await relationshipApi.restore(treeId, rel.id);
            },
          }),
        });
        return true;
      },

      async disconnect(id: string) {
        const before = dataRef.current?.relationships.find((rel) => rel.id === id);
        if (!before) return false;
        const hide = () =>
          commit((d) => ({
            ...d,
            relationships: d.relationships.filter((rel) => rel.id !== id),
          }));
        const show = () =>
          commit((d) =>
            d.relationships.some((rel) => rel.id === before.id)
              ? d
              : { ...d, relationships: [...d.relationships, before] },
          );
        pushChange({
          description: 'Remove connection',
          apply: hide,
          revert: show,
          save: () => relationshipApi.delete(treeId, id),
          undo: () => ({
            apply: show,
            revert: hide,
            save: () => relationshipApi.restore(treeId, id),
          }),
          redo: () => ({
            apply: hide,
            revert: show,
            save: () => relationshipApi.delete(treeId, id),
          }),
        });
        return true;
      },

      /** Birth, adopted, step: the server keeps the kind fixed, so the connection is replaced. */
      async setKind(r: Relationship, type: string) {
        const next = makeRelationship(
          treeId,
          crypto.randomUUID(),
          {
            person_a_id: r.person_a_id,
            person_b_id: r.person_b_id,
            type,
            metadata: r.metadata,
          },
          new Date().toISOString(),
        );
        const showNext = () =>
          commit((d) => {
            if (d.relationships.some((rel) => rel.id === next.id)) return d;
            return {
              ...d,
              relationships: d.relationships.map((rel) => (rel.id === r.id ? next : rel)),
            };
          });
        const showOld = () =>
          commit((d) => {
            if (!d.relationships.some((rel) => rel.id === next.id)) return d;
            return {
              ...d,
              relationships: d.relationships.map((rel) => (rel.id === next.id ? r : rel)),
            };
          });
        const save = async () => {
          await relationshipApi.delete(treeId, r.id);
          try {
            await relationshipApi.create(treeId, next);
          } catch (err) {
            await relationshipApi.restore(treeId, r.id).catch(() => {});
            throw err;
          }
        };
        const undoServer = async () => {
          await relationshipApi.delete(treeId, next.id);
          try {
            await relationshipApi.restore(treeId, r.id);
          } catch (err) {
            await relationshipApi.restore(treeId, next.id).catch(() => {});
            throw err;
          }
        };
        const redoServer = async () => {
          await relationshipApi.delete(treeId, r.id);
          try {
            await relationshipApi.restore(treeId, next.id);
          } catch (err) {
            await relationshipApi.restore(treeId, r.id).catch(() => {});
            throw err;
          }
        };
        pushChange({
          description: 'Change connection',
          apply: showNext,
          revert: showOld,
          save,
          undo: () => ({ apply: showOld, revert: showNext, save: undoServer }),
          redo: () => ({ apply: showNext, revert: showOld, save: redoServer }),
        });
        return true;
      },

      async updateRelationship(r: Relationship, metadata: Record<string, string>) {
        const before = dataRef.current?.relationships.find((rel) => rel.id === r.id) ?? r;
        const previous = previousMetadata(before, metadata);
        const apply = (values: Record<string, unknown>) =>
          replaceRelationship(r.id, (rel) => applyRelationshipPatch(rel, values));
        const revert = (applied: Record<string, unknown>, prior: Record<string, unknown>) =>
          replaceRelationship(r.id, (rel) => revertRelationshipPatch(rel, applied, prior));
        pushChange({
          description: 'Edit relationship',
          apply: () => apply(metadata),
          revert: () => revert(metadata, previous),
          save: () => relationshipApi.update(treeId, r.id, metadata),
          undo: () => ({
            apply: () => apply(previous),
            revert: () => revert(previous, metadata),
            save: () => relationshipApi.update(treeId, r.id, previous),
          }),
          redo: () => ({
            apply: () => apply(metadata),
            revert: () => revert(metadata, previous),
            save: () => relationshipApi.update(treeId, r.id, metadata),
          }),
        });
        return true;
      },

      setLayout(mode: LayoutMode, positions?: Positions) {
        if (dataRef.current?.tree.kind === 'combined') return;
        merge((d) => ({ mode, saved: positions ?? d.saved }));
        const saved = positions ?? dataRef.current?.saved ?? {};
        layoutApi
          .save(treeId, { layout_mode: mode, node_positions: mode === 'FREE' ? saved : {} })
          .catch((err) => toast.error(errorText(err)));
      },

      /** Links or separates two source-tree copies in a combined tree. */
      async setMatch(a: string, b: string, relation: 'same' | 'different' | 'auto') {
        const result = await combinedApi.setMatch(treeId, a, b, relation);
        await refreshPeople();
        return result;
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
  }, [treeId, commit, merge, refreshPeople, pushChange, serverChange, enqueue]);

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
  const combined = data?.tree.kind === 'combined';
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
    fields: data?.fields ?? [],
    sources: data?.sources ?? [],
    combined,
    canEdit: !combined && (role === 'owner' || role === 'admin'),
    isMember: !combined && !!role && role !== 'public',
    refreshPeople,
    refreshSources,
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

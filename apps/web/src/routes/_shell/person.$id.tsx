import { createFileRoute, redirect } from '@tanstack/react-router';

import { personApi } from '@/lib/api';

// People open inside their tree; this keeps old links to a person working.
export const Route = createFileRoute('/_shell/person/$id')({
  beforeLoad: async ({ params }) => {
    const person = await personApi.get(params.id).catch(() => null);
    if (!person) throw redirect({ to: '/' });
    throw redirect({
      to: '/tree/$id',
      params: { id: person.tree_id },
      search: { person: person.id },
    });
  },
});

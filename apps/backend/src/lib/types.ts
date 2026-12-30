/** Shapes returned by the HTTP API, shared by the GEDCOM, book and duplicate helpers. */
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

export interface Tree {
  id: string;
  name: string;
  description: string;
  cover_image: string;
  is_public: boolean;
  created_at: string;
  updated_at: string;
  kind?: 'standard' | 'combined';
  user_role?: string;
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
  tree_id: string;
  type: string;
  title: string;
  date: string;
  body: string;
  pinned: boolean;
  author: string | null;
  person_ids: string[];
  created_at: string;
  updated_at?: string;
}

export interface Residence {
  person_id: string;
  from_date: string;
  to_date: string;
}

export interface Place {
  id: string;
  tree_id: string;
  name: string;
  address: string;
  notes: string;
  residences: Residence[];
  created_at: string;
}

export interface Media {
  id: string;
  person_id: string | null;
  memory_id: string | null;
  name: string;
  mime: string;
  size: number;
  created_at: string;
}

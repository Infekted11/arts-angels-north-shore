import {createSupabaseEditor} from '../../../server/supabase.js';
Deno.serve(createSupabaseEditor(Deno.env.toObject()));

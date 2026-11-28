-- Seed 17 Individual Accounts for Local / VPS PostgreSQL
-- 1 Super Admin (superadmin) + 16 Employees (express_1..paradise_2)

DO $$
DECLARE
  v_admin_id UUID;
  v_emp_id UUID;
  v_branch RECORD;
  v_slug TEXT;
  v_uname TEXT;
  v_email TEXT;
  v_admin_pw TEXT := crypt('AdminBrilink#2026!', gen_salt('bf'));
  v_emp_pw TEXT := crypt('KasirBrilink#2026!', gen_salt('bf'));
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.user_profiles WHERE username = 'superadmin') THEN
    v_admin_id := gen_random_uuid();
    INSERT INTO auth.users (id, email, encrypted_password)
    VALUES (v_admin_id, 'superadmin@brilink.local', v_admin_pw);
    INSERT INTO public.user_profiles (id, username, full_name, role, branch_id, default_shift, is_active)
    VALUES (v_admin_id, 'superadmin', 'Super Admin BRILink', 'SUPER_ADMIN', NULL, NULL, TRUE);
  END IF;

  FOR v_branch IN SELECT id, code, name FROM public.branches ORDER BY code ASC LOOP
    v_slug := lower(regexp_replace(v_branch.name, '[^a-zA-Z0-9]+', '', 'g'));

    -- Admin 1 (Shift Pagi)
    v_uname := v_slug || '_1';
    v_email := v_uname || '@brilink.local';
    IF NOT EXISTS (SELECT 1 FROM public.user_profiles WHERE username = v_uname) THEN
      v_emp_id := gen_random_uuid();
      INSERT INTO auth.users (id, email, encrypted_password) VALUES (v_emp_id, v_email, v_emp_pw);
      INSERT INTO public.user_profiles (id, username, full_name, role, branch_id, default_shift, is_active)
      VALUES (v_emp_id, v_uname, 'Admin 1 ' || v_branch.name, 'EMPLOYEE', v_branch.id, 'MORNING', TRUE);
      INSERT INTO public.employee_assignments (user_id, branch_id, shift_type, is_active)
      VALUES (v_emp_id, v_branch.id, 'MORNING', TRUE);
    END IF;

    -- Admin 2 (Shift Sore)
    v_uname := v_slug || '_2';
    v_email := v_uname || '@brilink.local';
    IF NOT EXISTS (SELECT 1 FROM public.user_profiles WHERE username = v_uname) THEN
      v_emp_id := gen_random_uuid();
      INSERT INTO auth.users (id, email, encrypted_password) VALUES (v_emp_id, v_email, v_emp_pw);
      INSERT INTO public.user_profiles (id, username, full_name, role, branch_id, default_shift, is_active)
      VALUES (v_emp_id, v_uname, 'Admin 2 ' || v_branch.name, 'EMPLOYEE', v_branch.id, 'AFTERNOON', TRUE);
      INSERT INTO public.employee_assignments (user_id, branch_id, shift_type, is_active)
      VALUES (v_emp_id, v_branch.id, 'AFTERNOON', TRUE);
    END IF;
  END LOOP;
END $$;

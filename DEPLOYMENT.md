# WORKPULSE — Cloud Sync, Security & Vercel Deployment Guide

## 1. Supabase Project Setup

1. Create a new project in [Supabase](https://supabase.com/).
2. Open the **SQL Editor** in your Supabase Dashboard and execute the migration scripts in exact order:
   1. `supabase/migrations/001_initial_schema.sql`
   2. `supabase/migrations/002_rls_security_and_realtime.sql`
3. Verify in **Database -> Tables** that Row Level Security (`RLS`) is **ENABLED** on all tables:
   - `workspace_config`
   - `user_profiles`
   - `tasks`
   - `task_updates`
   - `work_logs`
   - `work_log_task_entries`
   - `tracking_schedules`
   - `blockers`
   - `doubts`
   - `learning_journal`
   - `notifications`
4. Verify in **Database -> Replication** (or `supabase_realtime` publication) that realtime is enabled on:
   `user_profiles`, `tasks`, `task_updates`, `work_logs`, `tracking_schedules`, `blockers`, `doubts`, `learning_journal`, `notifications`.

---

## 2. Authentication & Redirect URLs

In **Supabase Dashboard -> Authentication -> URL Configuration**:
- **Site URL**: `https://your-workpulse-domain.vercel.app`
- **Redirect URLs** (add all that apply):
  - `https://your-workpulse-domain.vercel.app/**`
  - `https://your-workpulse-domain.vercel.app/reset-password`
  - `http://localhost:5173/**` (for local development)
  - `http://localhost:5173/reset-password`

### Owner-Only Workspace Setup (Important)
1. Open your deployed WorkPulse URL and use the **OWNER SETUP** tab to register your personal owner account.
2. Confirm your email address via the verification email (if Email Confirmations are enabled).
3. As soon as your owner account is created, `workspace_config.registration_locked` automatically flips to `true`, locking public registration in the app UI and restricting all RLS policies strictly to your owner `user_id`.
4. **Hardening Tip**: In **Supabase Dashboard -> Authentication -> Providers -> Email**, you can also turn OFF **"Allow new users to sign up"** after your initial owner account is verified so Supabase Auth itself refuses any further external signups.

---

## 3. Environment Variables

### Local Development (`.env.local`)
Copy `.env.example` to `.env.local` and fill in your Supabase project values (from **Project Settings -> API**):

```env
VITE_SUPABASE_URL=https://your-project-ref.supabase.co
VITE_SUPABASE_ANON_KEY=your-supabase-anon-or-publishable-key
```

> **Security Rule**: Never place `SUPABASE_SERVICE_ROLE_KEY` in `.env`, `.env.local`, or Vercel `VITE_*` variables. Only the public `anon` / publishable key belongs in browser code; database security is enforced by PostgreSQL Row Level Security.

### Vercel Production Deployment
1. Push this repository to GitHub.
2. Import the repository in [Vercel](https://vercel.com/).
3. Configure Build & Output:
   - Framework Preset: **Vite**
   - Build Command: `npm run build`
   - Output Directory: `dist`
4. Add Environment Variables in **Vercel -> Project Settings -> Environment Variables**:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - (Optional) `VITE_SITE_URL` = `https://your-workpulse-domain.vercel.app`
5. Deploy! `vercel.json` automatically configures SPA fallback rewrites (`/login`, `/reset-password`, etc.) and Service Worker cache headers.

---

## 4. Multi-Device Verification Checklist

1. **TEST 1**: Open the deployed app and register the initial owner account via **OWNER SETUP**. Confirm public registration immediately locks.
2. **TEST 2**: Log in on your laptop.
3. **TEST 3**: Create a Daily Work Report (and/or tasks). Confirm the Header badge shows **Synced**.
4. **TEST 4**: Open the deployed URL on your mobile phone (or install as PWA).
5. **TEST 5**: Sign in with the same owner credentials.
6. **TEST 6**: Verify the same report and tasks appear automatically on mobile.
7. **TEST 7**: Edit the report on mobile and save.
8. **TEST 8**: Verify the laptop updates automatically in real time without manually refreshing.
9. **TEST 9**: Log out and confirm protected dashboard routes redirect back to `/login`.
10. **TEST 10**: Attempt login with an unauthorized account; confirm **ACCESS RESTRICTED** is displayed and zero private records can be retrieved or written under RLS.
11. **TEST 11**: Toggle Airplane Mode / disconnect internet, edit a task or report, confirm **Offline (1)** queue badge appears, then reconnect and confirm automatic cloud sync.
12. **TEST 12**: On a browser with existing LocalStorage `workpulse_storage_v2` data, sign in and confirm the Migration Screen imports all historical tasks, task updates, ratings, reports, and schedules without duplicates.

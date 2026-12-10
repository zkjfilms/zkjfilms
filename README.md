This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Site photos

Site photos are managed in the admin, not in code.

- **Admin → Library:** upload photos (JPG, PNG, WebP or AVIF up to 96 MB, with location data removed), edit alt text (or click **Suggest alt text** for a draft from Claude to review before saving), category and tags, and see where each photo is used.
- **Admin → Galleries → [gallery] → select → Use on site:** copies photos into the library after a model-release check. Without a signed release, you type the client's name to confirm, and that override is recorded.
- **Admin → Site photos:** edit the grids (drag, Shuffle, Add, Remove) and the fixed spots (Replace, focal point, optional phone image). Changes go live within seconds.

Owner setup, done once:

1. The SQL in `supabase/schema.sql` under "Media library + site photos". Already run on 2026-12-09.
2. An R2 lifecycle rule on the private bucket that deletes `library-incoming/` objects after 1 day.
3. The Vercel env vars `R2_PUBLIC_ACCESS_KEY_ID`, `R2_PUBLIC_SECRET_ACCESS_KEY` and `R2_PUBLIC_BUCKET_NAME`. Add `ANTHROPIC_API_KEY` too, for Suggest alt text.
4. Before deploying this to production, run `npm run dev` locally and click **Import current site photos** in Admin → Site photos. This fills every spot from the old hardcoded lists, so production never shows empty spots. It's safe to run more than once.

Deleting a migrated photo (`hero.jpg`, `headshots/…`) removes it from the library but leaves the file in R2.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

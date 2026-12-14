# Permanent Meta tokens (System User)

A token pasted from Graph API Explorer lasts about an hour. An extended one lasts
about 60 days, after which that account's dashboard and sheet stop updating. A
**System User token** set to "Never expire" doesn't depend on any person's login
and doesn't need renewing.

## What you need

- **Admin of the business portfolio that owns the account's Facebook Page.**
  Check the owner on the Page under Settings → Page setup → Page access →
  Business portfolio access. For example, CCIS is owned by portfolio
  930007599100696, not 9826057017410431.
- **The Meta app the tool uses for that account, added to the same portfolio.**
  For CCIS that's the app whose ID ends in …070; for the others it's
  "SkilliZee - Social Media".

## Steps (once per portfolio)

1. **Open Business settings.** Go to business.facebook.com/settings and switch
   to the portfolio that owns the Page.
2. **Connect the app.** Go to Accounts → Apps → Add → Connect an app ID, and
   enter the app ID.
3. **Create a system user.** Go to Users → System users → Add, name it
   "SM Tool", and give it the role **Admin**.
4. **Assign assets.** On the system user, click **Assign assets** and add:
   - the Facebook Page, with full control
   - the Instagram account, with full control
   - the app
5. **Generate a token.** Click **Generate new token**, choose the app, set the
   expiry to **Never**, and tick these permissions:
   - `instagram_basic`
   - `instagram_manage_insights`
   - `pages_show_list`
   - `pages_read_engagement`
   - `pages_read_user_content`

   Copy the token. Never paste it into chat, email or a document.
6. **Find the IDs.** In Graph API Explorer, paste the token and run:
   `me/accounts?fields=id,name,instagram_business_account{id,username}`.
   Note the Page `id` and `instagram_business_account.id`.
7. **Save it in the tool.** Go to Admin → Brand Accounts → the account →
   **Edit / Connect**. Paste the token, the Instagram business account ID and
   the Facebook Page ID, then save.
8. **Check it.** Click **Check connection** on that account. The token row
   should read "Never expires" and every row should be green.

Repeat steps 4–8 for each account in the portfolio. You can reuse one system
user for several Pages if they are all assigned to it.

## If something fails

- **Error #10 on views or profile visits.** The Instagram account isn't fully
  linked to the Page. In the Page's Linked accounts, the "Review account
  connection" warning must be gone.
- **Assign assets doesn't list the Page.** You're in a portfolio that is only
  a partner on that Page. Switch to the portfolio that owns the Page.

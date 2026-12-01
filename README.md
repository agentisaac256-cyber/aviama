# AviaSignals

Aviator signal service with MarzPay deposits, user accounts, and admin control panel.

## Quick start

```bash
node server.js
```

- Site: http://localhost:3000  
- Admin: http://localhost:3000/admin  

## Admin login

- Email: `aviatorpredicta@gmail.com`
- Phone (also works): `0779019391`
- Password: `Ug2530050`

Admin can:
- View all registered users
- Confirm paid users (activates plan)
- Add funds / set balance
- Edit plan, status, notes
- Delete users
- View payments
- Send notices (all users or one email)

## Support

Email: **aviatorpredicta@gmail.com**

## Deploy (Render / Railway / VPS)

```bash
npm start
```

Set:

```bash
PUBLIC_URL=https://your-domain.com
PORT=3000
```

## Files

| Path | Role |
|------|------|
| `server.js` | Site, MarzPay, users, admin API |
| `admin.html` | Admin dashboard |
| `index.html` | Public site + predictor dashboard |
| `data/` | users, payments, notices (created at runtime) |

## Notes

- User passwords are stored in `data/users.json` (hash them for production).
- Admin session token is required for `/api/admin/*`.
- MarzPay webhooks auto-confirm users when payment completes.

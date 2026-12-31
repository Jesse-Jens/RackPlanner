# RackPlanner behind Cloudflare

Staff and customers each get their own address. Cloudflare Access asks them to sign in, and a tunnel brings
the traffic to the server. No port of the server is open to the internet.

```
staff      -> rack.example.com   -> Access application "RackPlanner"          \
                                                                               tunnel -> app:3000 / app:3001
customers  -> klant.example.com  -> Access application "RackPlanner customers" /
```

RackPlanner checks the signed token of Access again on every request, with the audience of that one
application. A request that did not come through Access is refused, and a token for customers does not work
on the address of staff.

You need a domain on Cloudflare, a Zero Trust organisation (the free plan is enough to start), a server with
Docker, and Entra ID for the accounts of staff. The names of buttons below were taken from the documentation of
Cloudflare in December 2026 and may have changed since; every step links to the page it came from. These steps
were not tried with a real Cloudflare account while building RackPlanner.

## 1. Get the code and make the settings file

```bash
git clone https://github.com/jesse-jens/rackplanner.git && cd rackplanner
```

```bash
cp .env.example .env && chmod 600 .env
```

Fill in `PUBLIC_URL`, `CUSTOMER_PUBLIC_URL` and `INITIAL_ADMIN_EMAILS` (your own address, exactly as Entra ID
sends it). The other values come from the next steps.

## 2. Entra ID as identity provider

[Documentation](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/entra-id/)

In the Entra admin center:

1. **Enterprise applications > New application > Create your own application**. Choose "Register an
   application to integrate with Microsoft Entra ID (App you're developing)".
2. Redirect URI, platform Web: `https://<team name>.cloudflareaccess.com/cdn-cgi/access/callback`. The team
   name is in Zero Trust under **Settings > Team name and domain**.
3. Copy the **Application (client) ID** and the **Directory (tenant) ID**.
4. **Client credentials > New client secret**. Copy the value at once, and put the date on which it expires in
   your calendar: nobody can sign in after that.
5. **API permissions > Microsoft Graph > Delegated permissions**: `email`, `offline_access`, `openid`,
   `profile`, `User.Read`, `Directory.Read.All`, `GroupMember.Read.All`. Then **Grant admin consent**.

In Cloudflare: **Zero Trust > Integrations > Identity providers > Add new identity provider > Azure AD**. Fill
in the three values, switch on **Support Groups** if you want to use an Entra group below, save and choose **Test**.

## 3. How customers sign in

Customers are usually not in your Entra ID. Two ways that work:

- Invite them as guests in Entra ID. You then manage MFA in one place.
- Add the identity provider **One-time PIN**. Access then sends a code by e-mail. That proves that somebody can
  read the mailbox and is only one factor, so also switch on the MFA of Access itself (step 5).

There are no public links. Everybody has an account of their own.

## 4. Two Access applications

[Documentation](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/)

**Zero Trust > Access controls > Applications > Create new application > Self-hosted and private**. Make two:

|                   | RackPlanner                       | RackPlanner customers                          |
| ----------------- | --------------------------------- | ---------------------------------------------- |
| Public hostname   | `rack.example.com`                | `klant.example.com`                            |
| Identity provider | Entra ID only                     | Entra ID for guests, or One-time PIN           |
| Policy: Allow     | Include: the Entra group of staff | Include: the e-mail addresses of the customers |
| Session duration  | 12 hours or less                  | 12 hours or less                               |

Never use Include **Everyone**, or Include **Login Methods: One-time PIN** on its own: then anybody with a
mailbox gets past Access. They would still get no further than "no access" in RackPlanner, because it only knows
the accounts an administrator added, but there is no reason to rely on one lock.

Copy the audience (AUD) of each application: **Applications > Edit > Additional settings**
([documentation](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)).
Put them in `.env` as `CF_ACCESS_AUD` and `CF_ACCESS_CUSTOMER_AUD`, with the team domain in
`CF_ACCESS_TEAM_DOMAIN`. The application refuses to start when the two are the same.

Do this before you open the tunnel in step 7.

## 5. MFA

Choose at least one:

- **In Entra ID**: a Conditional Access policy that requires MFA for the application of step 2. Cloudflare can
  check that it happened: add **Require > Authentication method > mfa** to the Allow policy.
- **In Access** ([documentation](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/independent-mfa/)):
  **Access controls > Access settings > Allow multi-factor authentication (MFA)**, then per application
  **Edit > Authentication > MFA > Custom MFA settings**. This also works for customers with a one-time PIN.

## 6. Only from known IP addresses

An IP list belongs in the **same Allow policy, under Require**:

| Rule    | Selector    | Value                          |
| ------- | ----------- | ------------------------------ |
| Include | Entra group | Staff                          |
| Require | IP ranges   | `203.0.113.10/32`, for example |

Include and Require are both needed: somebody has to be staff **and** has to be on that address.
[Values inside one Require rule are combined with "and"](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/).
For several offices, make a reusable list or rule group with "or" inside it and require that one; test it from each
address.

**Do not make a Bypass policy for the IP list.** Bypass switches Access off for that traffic: nobody signs in,
MFA is skipped and
[the requests are not logged](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/).
Bypass is also evaluated before Allow, so it wins from every other rule. RackPlanner then gets requests without a
token and refuses them, so the people in that office cannot work either.

## 7. The tunnel

[Documentation](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/)

1. **Networking > Tunnels > Create a tunnel**, and give it a name.
2. The command that is shown contains the token: the long text after `--token`, or after `service install`. Put
   it in `.env` as `TUNNEL_TOKEN`. Do not run the command itself; the tunnel runs in a container next to the
   application.
3. Start everything:

   ```bash
   docker compose up -d --build
   ```

4. In the tunnel: **Routes > Add route > Published application**, twice:

   | Hostname            | Service URL       |
   | ------------------- | ----------------- |
   | `rack.example.com`  | `http://app:3000` |
   | `klant.example.com` | `http://app:3001` |

   `app` is the name of the container on the internal network. Traffic between the two containers does not leave
   the server. Do not mix up the ports: each entrance only accepts the audience of its own application.

## 8. The first administrator

Open `https://rack.example.com` and sign in with the address from `INITIAL_ADMIN_EMAILS`. You are now
administrator, and that setting has no effect any more. Add the others under **Users**: first the account in
RackPlanner with a role, and for customers also the address in the Allow policy of the customer application.

## 9. Check it

- `https://rack.example.com` in a private window asks to sign in.
- `https://klant.example.com/api/users` gives 404, also when you are signed in as administrator.
- From an address that is not on the IP list you do not get in.
- `docker compose ps` shows no published ports.
- Sign in as somebody who is in Entra ID but not in RackPlanner: "no access".

## Take away somebody's access

Block the account in RackPlanner under **Users**. That works at once and also ends open live views. Then remove the
person from Entra ID or from the policy, so they do not get past Access either.
[Access sessions can be revoked](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/session-management/)
under **Team & Resources > Users > Action > Revoke**.

## Good to know

- Cloudflare refuses uploads above
  [100 MB on the Free and Pro plans](https://developers.cloudflare.com/workers/platform/limits/). A customer
  file with many photos can be larger, and can then only be imported on a higher plan.
- The application itself only makes a connection to `https://<team name>.cloudflareaccess.com/cdn-cgi/access/certs`,
  to fetch the keys with which it checks the tokens.
- Update: `git pull`, then `docker compose up -d --build`. A backup is made before the database changes, see
  [BACKUP.md](BACKUP.md). `git pull` does not bring a new version of `cloudflared` by itself: its version is in
  `docker-compose.yml`.

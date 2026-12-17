# File storage on AWS (photos, videos, documents)

How the three pieces fit together:

| Piece | Job |
|---|---|
| **Firebase** | Sign-in and the database (unchanged). The database keeps each file's `key` and URL. |
| **AWS** | Holds the files: an S3 bucket, CloudFront for fast public photos and videos, and a small Lambda "signer". |
| **GitHub** | Tests the signer on every PR and deploys its code to AWS on merge to `main`. Builds the app with the signer's address. |

The app never holds AWS keys. It sends its Firebase sign-in token to the signer, which checks it and returns a
link that can upload **one** file of the stated type and size within 5 minutes. The browser uploads straight to S3.

| Kind | Allowed | Max | Who can see it |
|---|---|---|---|
| `photo` | JPG, PNG, WebP, GIF, HEIC | 10 MB | Public link on CloudFront (`public/{uid}/photos/…`) |
| `video` | MP4, WebM, MOV | 100 MB | Public link on CloudFront (`public/{uid}/videos/…`) |
| `document` | PDF, JPG, PNG, WebP | 20 MB | Private (`private/{uid}/documents/…`): owner, or an admin with the `admin` custom claim, gets a 5-minute link |

Until it is set up, the app keeps using Firebase Storage, so merging this changes nothing on the live site.

## One-time setup (about 15 minutes)

1. **Confirm your Region**: AWS Settings > View all projects > Overview > Additional Info > Region.
   Everything below must be created in that Region (CloudFront is global, which is fine).
2. **Create the stack**: AWS Management Console > CloudFormation (in your selected Region) > Create stack >
   With new resources > Upload a template file > `aws/storage/template.yaml`. Stack name: `konnects-files`.
   - Add your custom domain to `AllowedOrigins` if you have one.
   - Set `CreateGitHubOidcProvider` to `false` only if your project already has the GitHub identity provider.
   - Tick "I acknowledge that AWS CloudFormation might create IAM resources" and create. CloudFront takes a few minutes.
3. **Copy the stack Outputs into GitHub** (repo Settings > Secrets and variables > Actions):
   - Secret `AWS_DEPLOY_ROLE_ARN` = `GitHubDeployRoleArn`
   - Variable `AWS_REGION` = your selected Region (for example `eu-west-2`)
   - Variable `AWS_SIGNER_FUNCTION` = `SignerFunctionName`
   - Variable `AWS_STORAGE_URL` = `StorageApiUrl`
4. **Deploy the signer**: GitHub > Actions > "Deploy AWS storage signer" > Run workflow (on `main`).
5. **Rebuild the site**: the next merge to `main` builds the app with `AWS_STORAGE_URL`, and new uploads go to AWS.

For local development put `VITE_AWS_STORAGE_URL=<StorageApiUrl>` in `konnects/.env.local`.

## Using it in the app

```ts
import { uploadToAws, getAwsFileUrl, deleteFromAws, awsStorageEnabled } from '../lib/awsStorage';

const { key, url } = await uploadToAws(file, 'photo', { onProgress: (p) => setProgress(p) });
// save key (and url for photos/videos) on the Firestore document

const link = await getAwsFileUrl(docKey); // private documents: a 5-minute link
await deleteFromAws(key);
```

Profile photos already use it (`konnects/src/features/profile/profilePhoto.ts`).

## Costs and safety

- S3 storage, CloudFront traffic and Lambda calls are pay-as-you-go. Small for a new app, but videos add up:
  check AWS Billing and Cost Management and set a budget. If you have a spend limit and it is reached,
  your project pauses and uploads fail with Access Denied.
- The bucket blocks all public access. CloudFront can read only `public/`. Every request must use HTTPS.
- The GitHub role can only update this one Lambda's code, and only from the `main` branch.
- The bucket is kept if the stack is deleted (so files are never lost by accident). Empty and delete it by hand to remove it.

## Tests

`npm run test:aws` (signer: request signing checked against AWS's published example, token checks, upload rules)
and `npm --prefix konnects test` (app client).

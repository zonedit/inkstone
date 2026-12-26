# Accounts and resource permissions

## Accounts

The first account remains the instance owner. In Settings → User management, the owner can create members, change display names, disable or enable accounts, reset member passwords, and configure resource policies. Sensitive changes require the owner's current password. Password resets and status changes invalidate sessions, MCP keys and OAuth grants for the target account. Existing TOTP enrollment remains in place.

The owner cannot browse another account's private library through the management API. An owner who can reset a password can potentially impersonate that account, subject to its second factor. Treat owner access as highly privileged.

## Policies

Existing accounts retain full access to their own library. Existing MCP keys retain their previous scopes and receive an all-resources policy. New keys start with no resource rules. Configure policies in Settings → MCP or in User management. Rules identify resources by ID. The key editor offers the current user's resource names as suggestions. For another account, obtain resource IDs from that account's owner.

A policy is either all resources or a union of rules. Each rule requires read access and may add create, update, or delete. Folder rules can include descendants. A folder rule applies to notes in that folder and to the folder itself. Note rules apply to one note. Tag rules apply to the tag and notes currently carrying it. Unfiled rules apply to notes without a folder. The tag collection rule permits creating tags without granting access to existing tags.

For MCP, the effective permission is the intersection of the account policy, key policy, and MCP scopes and settings. OAuth uses the account policy and its granted scopes. Changes are checked on subsequent requests. Previously downloaded content cannot be recalled from a client.

Restricted access deliberately blocks operations that could affect resources outside the policy. Folder moves and nonempty folder deletion, tag renames and nonempty tag deletion, permanent purge, sharing, backups, exports, and unsupported MCP tools require unrestricted access. Restricted attachment access requires an associated readable note. Tag changes in note content require update permission on each changed existing tag and cannot grant additional note operations. Creating tagged notes currently requires unrestricted access.

## Owner password recovery

An owner who has forgotten the password can use a trusted deployment terminal after backing up D1. Run:

    node scripts/recover-owner.mjs owner-username

The script prompts without echoing the new password and prints SQL containing a password hash. Review the SQL, save it to a protected temporary file, and apply it to the intended D1 database using Wrangler's `d1 execute` command. Use the deployment's configured database name and environment. Remove the temporary file after use. The SQL invalidates sessions and MCP credentials for the named owner. It preserves TOTP; recovery codes are still needed if the second factor is unavailable.

## Deployment

The Worker applies the additive schema migration on startup. Back up D1 before deployment and verify the migration on a staging database. Test both an existing key and a new restricted key against your MCP client. No cross-account sharing is introduced.

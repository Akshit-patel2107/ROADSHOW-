import React, { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  History,
  Lock,
  Plus,
  Shield,
  Users,
} from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import { canPerformOrgAction, resolveEffectiveOrgRole } from '../engine/validation';
import { roadshadowFetch } from '../lib/apiClient';
import { Card, PageHeader } from '../components/ui';
import type {
  OrgMembershipRecord,
  OrgRole,
  OrganisationRecord,
  OrganisationType,
} from '../types/roadshadow';

const ORG_ROLES: OrgRole[] = [
  'SUPER_ADMIN',
  'ORGANISATION_ADMIN',
  'INCIDENT_REVIEWER',
  'FIELD_INSPECTOR',
  'ANALYST',
  'VIEWER',
];

const ORG_TYPES: OrganisationType[] = [
  'Municipal authority',
  'Highway operator',
  'Traffic management organisation',
  'Road inspection agency',
  'Private infrastructure operator',
];

interface AuditRow {
  id: string;
  actorName: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
  createdAt: string;
}

export function OrganisationPage() {
  const { currentUser, isDemoMode, pushToast } = useRoadshadow();
  const orgRole = resolveEffectiveOrgRole(currentUser?.role || 'VIEWER', currentUser?.orgRole);
  const canManageOrg = canPerformOrgAction(orgRole, 'manage_org_members');
  const isSuperAdmin = orgRole === 'SUPER_ADMIN';

  const [org, setOrg] = useState<OrganisationRecord | null>(null);
  const [members, setMembers] = useState<OrgMembershipRecord[]>([]);
  const [allOrgs, setAllOrgs] = useState<OrganisationRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditRow[]>([]);

  const [orgName, setOrgName] = useState('');
  const [orgType, setOrgType] = useState<OrganisationType>('Municipal authority');
  const [escHours, setEscHours] = useState(24);

  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPass, setNewPass] = useState('');
  const [newRole, setNewRole] = useState<OrgRole>('INCIDENT_REVIEWER');
  const [newDept, setNewDept] = useState('Road Safety Operations');

  const [createOrgName, setCreateOrgName] = useState('');
  const [createOrgType, setCreateOrgType] = useState<OrganisationType>('Highway operator');

  const loadOrg = useCallback(async () => {
    if (isDemoMode) return;
    const resp = await roadshadowFetch('/api/phase6/orgs/me');
    if (resp.ok) {
      const data = await resp.json();
      setOrg(data.organisation || null);
      if (data.organisation) {
        setOrgName(data.organisation.name);
        setOrgType(data.organisation.orgType);
        setEscHours(data.organisation.settings?.escalationHours ?? 24);
      }
      setMembers(Array.isArray(data.members) ? data.members : []);
      setAllOrgs(Array.isArray(data.allOrgs) ? data.allOrgs : []);
      setAuditLogs(Array.isArray(data.auditLogs) ? data.auditLogs : []);
    }
  }, [isDemoMode]);

  useEffect(() => {
    void loadOrg();
  }, [loadOrg]);

  const handleSaveOrgSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const resp = await roadshadowFetch('/api/phase6/orgs/me/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: orgName, orgType, escalationHours: Number(escHours) }),
    });
    if (!resp.ok) {
      const d = await resp.json().catch(() => ({}));
      pushToast({ type: 'error', title: 'Settings Rejected', description: d.error || 'Permission denied' });
      return;
    }
    pushToast({ type: 'success', title: 'Organisation Settings Updated' });
    await loadOrg();
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    const resp = await roadshadowFetch('/api/phase6/org/members', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        displayName: newName,
        email: newEmail,
        password: newPass,
        orgRole: newRole,
        department: newDept,
      }),
    });
    const d = await resp.json();
    if (!resp.ok) {
      pushToast({ type: 'error', title: 'Member Creation Failed', description: d.error || 'Error' });
      return;
    }
    pushToast({ type: 'success', title: 'Organisation Member Added', description: `${d.member.email} assigned ${d.member.orgRole}` });
    setNewName('');
    setNewEmail('');
    setNewPass('');
    await loadOrg();
  };

  const handleUpdateMemberRole = async (uid: string, nextRole: OrgRole) => {
    const resp = await roadshadowFetch(`/api/phase6/org/members/${uid}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgRole: nextRole }),
    });
    if (!resp.ok) {
      const d = await resp.json().catch(() => ({}));
      pushToast({ type: 'error', title: 'Role Change Rejected', description: d.error || 'Permission denied' });
      return;
    }
    pushToast({ type: 'success', title: 'Member Role Updated' });
    await loadOrg();
  };

  const handleCreateOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    const resp = await roadshadowFetch('/api/phase6/orgs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: createOrgName, orgType: createOrgType }),
    });
    const d = await resp.json();
    if (!resp.ok) {
      pushToast({ type: 'error', title: 'Organisation Creation Rejected', description: d.error || 'Requires SUPER_ADMIN' });
      return;
    }
    pushToast({ type: 'success', title: 'New Organisation Created', description: `${d.organisation.name} (${d.organisation.id})` });
    setCreateOrgName('');
    await loadOrg();
  };

  return (
    <div className="w-full min-w-0 space-y-6">
      <PageHeader
        title="Organisation, Teams & Backend Role Governance"
        description="Strict multi-tenant organisation isolation with backend-enforced roles (`SUPER_ADMIN`, `ORGANISATION_ADMIN`, `INCIDENT_REVIEWER`, `FIELD_INSPECTOR`, `ANALYST`, `VIEWER`)."
      />

      {!canManageOrg && (
        <div className="p-4 rounded-xl bg-[#E9B94D]/15 border border-[#E9B94D]/40 text-xs text-[#344B45] flex items-center gap-2">
          <Lock className="w-4 h-4 text-[#9A3412]" />
          You are signed in as <span className="font-mono font-bold">{orgRole}</span>. Administrative member edits and platform organisation settings are enforced and restricted on the backend.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 space-y-5">
          <Card className="p-5 space-y-3">
            <h2 className="text-sm font-bold text-[#344B45] flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#398B78]" /> Organisation Profile ({org?.id || 'Unloaded'})
            </h2>
            <form onSubmit={handleSaveOrgSettings} className="space-y-3 text-xs">
              <div>
                <label className="block text-[11px] text-[#52645C] mb-1">Organisation Name</label>
                <input
                  type="text"
                  disabled={!canManageOrg}
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg border border-[#DCE5DC] bg-[#F5F8F2] disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#52645C] mb-1">Account Category</label>
                <select
                  disabled={!canManageOrg}
                  value={orgType}
                  onChange={(e) => setOrgType(e.target.value as OrganisationType)}
                  className="w-full px-3 py-1.5 rounded-lg border border-[#DCE5DC] bg-[#F5F8F2] disabled:opacity-60"
                >
                  {ORG_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-[#52645C] mt-1">
                  Account classification only — implies no automated municipal or police API connection.
                </p>
              </div>
              <div>
                <label className="block text-[11px] text-[#52645C] mb-1">Unreviewed High/Critical Escalation Window (Hours)</label>
                <input
                  type="number"
                  min={1}
                  max={720}
                  disabled={!canManageOrg}
                  value={escHours}
                  onChange={(e) => setEscHours(Number(e.target.value) || 24)}
                  className="w-full px-3 py-1.5 rounded-lg border border-[#DCE5DC] bg-[#F5F8F2] font-mono disabled:opacity-60"
                />
              </div>
              {canManageOrg && (
                <button type="submit" className="px-4 py-1.5 rounded-full bg-[#344B45] text-white font-medium">
                  Save Organisation Settings
                </button>
              )}
            </form>
          </Card>

          {isSuperAdmin && (
            <Card className="p-5 space-y-3">
              <h2 className="text-sm font-bold text-[#344B45] flex items-center gap-2">
                <Shield className="w-4 h-4 text-[#F28C38]" /> Super Admin: Multi-Organisation Registry ({allOrgs.length})
              </h2>
              <form onSubmit={handleCreateOrg} className="space-y-2 text-xs">
                <input
                  type="text"
                  required
                  value={createOrgName}
                  onChange={(e) => setCreateOrgName(e.target.value)}
                  placeholder="New organisation name..."
                  className="w-full px-3 py-1.5 rounded-lg border border-[#DCE5DC] bg-[#FFFFFF]"
                />
                <select
                  value={createOrgType}
                  onChange={(e) => setCreateOrgType(e.target.value as OrganisationType)}
                  className="w-full px-3 py-1.5 rounded-lg border border-[#DCE5DC] bg-[#FFFFFF]"
                >
                  {ORG_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                <button type="submit" className="px-4 py-1.5 rounded-full bg-[#398B78] text-white font-medium">
                  Create Tenant Organisation
                </button>
              </form>
            </Card>
          )}
        </div>

        <div className="lg:col-span-7 space-y-5">
          <Card className="p-5 space-y-4">
            <h2 className="text-sm font-bold text-[#344B45] flex items-center gap-2">
              <Users className="w-4 h-4 text-[#398B78]" /> Organisation Members &amp; Role Assignment ({members.length})
            </h2>

            {canManageOrg && (
              <form onSubmit={handleAddMember} className="p-3 rounded-xl bg-[#F5F8F2] border border-[#DCE5DC] grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Member Full Name"
                  className="px-2.5 py-1.5 rounded border border-[#DCE5DC] bg-[#FFFFFF]"
                />
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="Email address"
                  className="px-2.5 py-1.5 rounded border border-[#DCE5DC] bg-[#FFFFFF]"
                />
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPass}
                  onChange={(e) => setNewPass(e.target.value)}
                  placeholder="Temporary password (8+ chars)"
                  className="px-2.5 py-1.5 rounded border border-[#DCE5DC] bg-[#FFFFFF]"
                />
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as OrgRole)}
                  className="px-2.5 py-1.5 rounded border border-[#DCE5DC] bg-[#FFFFFF]"
                >
                  {ORG_ROLES.filter((r) => isSuperAdmin || r !== 'SUPER_ADMIN').map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={newDept}
                  onChange={(e) => setNewDept(e.target.value)}
                  placeholder="Department"
                  className="px-2.5 py-1.5 rounded border border-[#DCE5DC] bg-[#FFFFFF]"
                />
                <button type="submit" className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-full bg-[#398B78] text-white font-medium">
                  <Plus className="w-3.5 h-3.5" /> Provision Member
                </button>
              </form>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#EDF4EC] text-[#52645C] text-[11px]">
                  <tr>
                    <th className="py-2 px-3">Member</th>
                    <th className="py-2 px-3">Department</th>
                    <th className="py-2 px-3">Authority Role</th>
                    <th className="py-2 px-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDF4EC]">
                  {members.map((m) => (
                    <tr key={m.id}>
                      <td className="py-2 px-3">
                        <p className="font-semibold text-[#344B45]">{m.displayName}</p>
                        <p className="text-[11px] text-[#52645C]">{m.email}</p>
                      </td>
                      <td className="py-2 px-3 text-[#52645C]">{m.department}</td>
                      <td className="py-2 px-3">
                        <select
                          disabled={!canManageOrg || m.uid === currentUser?.uid}
                          value={m.orgRole}
                          onChange={(e) => void handleUpdateMemberRole(m.uid, e.target.value as OrgRole)}
                          className="px-2 py-1 rounded border border-[#DCE5DC] bg-[#FFFFFF] font-mono text-[11px] disabled:opacity-60"
                        >
                          {ORG_ROLES.filter((r) => isSuperAdmin || r !== 'SUPER_ADMIN').map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2 px-3">
                        <span className="inline-flex items-center gap-1 text-[11px] text-[#166534]">
                          <CheckCircle2 className="w-3.5 h-3.5" /> {m.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="p-5 space-y-3">
            <h2 className="text-sm font-bold text-[#344B45] flex items-center gap-2">
              <History className="w-4 h-4 text-[#398B78]" /> Organisation Security &amp; Operations Audit Trail ({auditLogs.length})
            </h2>
            {auditLogs.length === 0 ? (
              <p className="text-xs text-[#52645C]">Audit logs are restricted to Administrators or no records exist yet.</p>
            ) : (
              <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1 text-xs">
                {auditLogs.slice(0, 40).map((a) => (
                  <div key={a.id} className="p-2.5 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC] flex items-start justify-between gap-2">
                    <div>
                      <span className="font-mono font-semibold text-[#0E7490]">{a.action}</span> ·{' '}
                      <span className="text-[#344B45]">{a.details}</span>
                      <p className="text-[10px] text-[#52645C]">
                        Actor: {a.actorName} ({a.actorRole}) · {a.targetType} #{a.targetId}
                      </p>
                    </div>
                    <span className="text-[10px] font-mono text-[#52645C] shrink-0">
                      {new Date(a.createdAt).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

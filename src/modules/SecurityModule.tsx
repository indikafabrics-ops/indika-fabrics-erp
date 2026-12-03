import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { once } from '../lib/once';
import { isHashed, hashPassword } from '../lib/password';
import { supabase, errMsg } from '../lib/supabase';
import { ALL_MENU_KEYS, MENU_ITEMS, MENU_GROUP, GROUP_TITLE, ADMIN_ONLY_MENUS, type MenuGroup, type MenuKey, type UserRole } from '../lib/constants';
import { getDefaultMenusForRole, getEffectiveMenus, normalizeRole } from '../lib/helpers';
import { loadShowroomLinks, loadPartyLinks, setShowroomLink, setPartyLink } from '../lib/showroomUsers';
import { getSettings } from '../lib/settings';
import { confirmDeleteRow } from '../lib/deleteGuard';
import { safeDeleteRow } from '../lib/recycle';
import { ErrorBanner, StatCard, TableWrap, notify, styles } from '../components/ui';

export default function SecurityModule({ currentUser }: { currentUser: any }) {
  const [users, setUsers] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [fullName, setFullName] = useState('');
  const [mobile, setMobile] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('OFFICE');
  const [showroomName, setShowroomName] = useState('');
  const [partyName, setPartyName] = useState(''); const [editParty, setEditParty] = useState('');
  const [editShowroom, setEditShowroom] = useState('');
  const [saving, setSaving] = useState(false);

  const [editingId, setEditingId] = useState<any>(null);
  const [editName, setEditName] = useState('');
  const [editMobile, setEditMobile] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('OFFICE');
  const [updatingId, setUpdatingId] = useState<any>(null);

  const [rightsUserId, setRightsUserId] = useState<any>(null);
  const [selectedRights, setSelectedRights] = useState<MenuKey[]>([]);
  const [savingRights, setSavingRights] = useState(false);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});

  const loadUsers = useCallback(async () => {
    const { data, error: err } = await supabase.from('pommys_users').select('*').order('id', { ascending: true });
    if (err) setError('Users load தோல்வி: ' + errMsg(err));
    else { setError(''); const links = await loadShowroomLinks(); const pl = await loadPartyLinks(); setUsers((data || []).map((u: any) => (links[String(u.id)] ? { ...u, role: 'SHOWROOM', showroom: links[String(u.id)] } : pl[String(u.id)] ? { ...u, party: pl[String(u.id)] } : u))); }
  }, []);

  useEffect(() => { loadUsers(); }, [loadUsers]);

  const countOf = (r: UserRole) => users.filter(u => normalizeRole(u.role) === r).length;

  const quotaOf = (r: UserRole) => (r === 'OFFICE' ? getSettings().maxOffice : getSettings().maxSalesman);
  const checkQuota = (targetRole: UserRole, excludeUserId?: any): boolean => {
    const others = users.filter(u => u.id !== excludeUserId);
    const n = others.filter(u => normalizeRole(u.role) === targetRole).length;
    if (targetRole === 'ADMIN' && n >= 1) { notify('Limit: ஒரு Admin கணக்கு மட்டுமே அனுமதி.', 'err'); return false; }
    if ((targetRole === 'OFFICE' || targetRole === 'SALESMAN') && n >= quotaOf(targetRole)) { notify(`Limit: அதிகபட்சம் ${quotaOf(targetRole)} ${targetRole} கணக்குகள் மட்டுமே (Settings-ல் மாற்றலாம்).`, 'err'); return false; }
    return true;
  };

  const mobileTaken = (m: string, excludeId?: any) => users.some(u => String(u.mobile_number).trim() === m.trim() && u.id !== excludeId);

  const handleAddUser = once('SecurityModule.tsx:handleAddUser:57', async (e: FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || !mobile.trim() || !password.trim()) return notify('Name, Mobile, Password மூன்றும் தேவை.', 'err');
    if (password.trim().length < 8) return notify('Password குறைந்தது 8 எழுத்து இருக்க வேண்டும்.', 'err');
    if (mobileTaken(mobile)) return notify('இந்த Mobile Number-க்கு ஏற்கனவே கணக்கு உள்ளது.', 'err');
    if (role === 'SHOWROOM' && !showroomName.trim()) return notify('Showroom பெயர் தேவை.', 'err');
    if (!checkQuota(role)) return;
    setSaving(true);
    try {
      // a Showroom login is stored as CUSTOMER + a Showroom link (no database change needed)
      const { data: ins, error: insErr } = await supabase.from('pommys_users').insert([{
        full_name: fullName.trim(), mobile_number: mobile.trim(), password: await hashPassword(password.trim()), role: role === 'SHOWROOM' ? 'CUSTOMER' : role, allowed_menus: getDefaultMenusForRole(role)
      }]).select('id');
      if (insErr) throw insErr;
      if (role === 'SHOWROOM' || (role === 'CUSTOMER' && partyName.trim())) {
        const id = ins && ins[0] ? ins[0].id : (await supabase.from('pommys_users').select('id').eq('mobile_number', mobile.trim()).limit(1)).data?.[0]?.id;
        if (id === undefined) throw new Error('User id கிடைக்கவில்லை.');
        if (role === 'SHOWROOM') await setShowroomLink(id, showroomName.trim()); else await setPartyLink(id, partyName.trim());
      }
      notify(`✅ ${fullName.trim()} (${role}) சேர்க்கப்பட்டது.`);
      setFullName(''); setMobile(''); setPassword(''); setShowroomName(''); setPartyName('');
      await loadUsers();
    } catch (err: any) {
      notify('User சேர்க்க முடியவில்லை: ' + errMsg(err), 'err');
    } finally {
      setSaving(false);
    }
  });

  const startEdit = (u: any) => {
    setRightsUserId(null);
    setEditingId(u.id);
    setEditName(u.full_name || '');
    setEditMobile(u.mobile_number || '');
    setEditPassword('');
    setEditRole(normalizeRole(u.role)); setEditShowroom(u.showroom || ''); setEditParty(u.party || '');
  };

  const handleSaveEdit = async (u: any) => {
    if (!editName.trim() || !editMobile.trim()) return notify('Name, Mobile தேவை.', 'err');
    if (mobileTaken(editMobile, u.id)) return notify('இந்த Mobile Number வேறொரு கணக்கில் உள்ளது.', 'err');
    const roleChanged = normalizeRole(u.role) !== editRole;
    if (roleChanged && u.id === currentUser?.id) return notify('உங்கள் சொந்த Role-ஐ மாற்ற முடியாது (Admin பூட்டிக்கொள்ளும் அபாயம்).', 'err');
    if (roleChanged && !checkQuota(editRole, u.id)) return;
    setUpdatingId(u.id);
    try {
      if (editRole === 'SHOWROOM' && !editShowroom.trim()) { notify('Showroom பெயர் தேவை.', 'err'); return; }
      const patch: any = { full_name: editName.trim(), mobile_number: editMobile.trim(), role: editRole === 'SHOWROOM' ? 'CUSTOMER' : editRole };
      if (editPassword.trim() && editPassword.trim().length < 8) { notify('Password குறைந்தது 8 எழுத்து இருக்க வேண்டும்.', 'err'); return; }
      if (editPassword.trim()) patch.password = await hashPassword(editPassword.trim());
      // a new role must not keep the old role's menu rights
      if (roleChanged) patch.allowed_menus = getDefaultMenusForRole(editRole);
      const { error: updErr } = await supabase.from('pommys_users').update(patch).eq('id', u.id);
      if (updErr) throw updErr;
      await setShowroomLink(u.id, editRole === 'SHOWROOM' ? editShowroom.trim() : null);
      await setPartyLink(u.id, editRole === 'CUSTOMER' && editParty.trim() ? editParty.trim() : null);
      notify('✅ User புதுப்பிக்கப்பட்டது.');
      setEditingId(null);
      await loadUsers();
    } catch (err: any) {
      notify('Update தோல்வி: ' + errMsg(err), 'err');
    } finally {
      setUpdatingId(null);
    }
  };

  const openRights = (u: any) => {
    setEditingId(null);
    setRightsUserId(u.id);
    setSelectedRights(getEffectiveMenus(u));
  };

  const toggleRight = (key: MenuKey) =>
    setSelectedRights(prev => (prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]));

  const handleSaveRights = async (userId: any) => {
    const clean = selectedRights.filter(k => !ADMIN_ONLY_MENUS.includes(k));
    const finalMenus: MenuKey[] = clean.length > 0 ? clean : ['catalog'];
    setSavingRights(true);
    try {
      const { error: updErr } = await supabase.from('pommys_users').update({ allowed_menus: finalMenus }).eq('id', userId);
      if (updErr) throw updErr;
      notify('✅ Menu Rights சேமிக்கப்பட்டன. (அடுத்த Login-ல் பொருந்தும்)');
      setRightsUserId(null);
      await loadUsers();
    } catch (err: any) {
      notify('Rights save தோல்வி: ' + errMsg(err), 'err');
    } finally {
      setSavingRights(false);
    }
  };

  const handleDelete = async (u: any) => {
    if (u.id === currentUser?.id) return notify('தற்போது Login செய்துள்ள கணக்கை நீக்க முடியாது.', 'err');
    try {
      const lines = await confirmDeleteRow('pommys_users', u, `User "${u.full_name}" (${u.mobile_number})`, true);
      if (!lines) return;
      await safeDeleteRow('pommys_users', u, `User: ${u.full_name} (${u.mobile_number})`, lines);
      try { await setShowroomLink(u.id, null); await setPartyLink(u.id, null); } catch { /* links only */ }
      loadUsers();
    } catch (e: any) { notify('Delete தோல்வி: ' + errMsg(e), 'err'); }
  };

  const plainCount = users.filter(u => u.password && !isHashed(u.password)).length;
  const [hashing, setHashing] = useState(false);
  const hashAll = async () => {
    if (!window.confirm(`${plainCount} பயனரின் Password-ஐ மீள முடியாதபடி பாதுகாப்பாக்கவா?\n\n• அவர்கள் அதே Password-ல் Login செய்யலாம்.\n• இனி Admin-ஆலும் அவற்றைப் பார்க்க முடியாது.\n• மறந்தால் Edit மூலம் புதிய Password அமைக்க வேண்டும்.`)) return;
    setHashing(true);
    let ok = 0;
    try {
      for (const u of users.filter(x => x.password && !isHashed(x.password))) {
        const { error: e } = await supabase.from('pommys_users').update({ password: await hashPassword(String(u.password)) }).eq('id', u.id);
        if (!e) ok++;
      }
      notify(`✅ ${ok} Password பாதுகாப்பாக்கப்பட்டது.`, ok === plainCount ? 'ok' : 'err');
      await loadUsers();
    } catch (e: any) { notify(errMsg(e), 'err'); } finally { setHashing(false); }
  };
  const rightsTarget = users.find(u => u.id === rightsUserId);
  const smallBtn = (bg: string, color: string, border: string) => ({ background: bg, color, border: `1px solid ${border}`, padding: '4px 8px', borderRadius: '6px', cursor: 'pointer', fontSize: '11px', fontWeight: 'bold' as const });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {error && <ErrorBanner message={error} onRetry={loadUsers} />}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '12px' }}>
        <StatCard label="ADMIN QUOTA" value={`${countOf('ADMIN')} / 1`} color="#dc2626" />
        <StatCard label="OFFICE STAFF QUOTA" value={`${countOf('OFFICE')} / ${getSettings().maxOffice}`} color="#2563eb" />
        <StatCard label="SALESMAN QUOTA" value={`${countOf('SALESMAN')} / ${getSettings().maxSalesman}`} color="#d97706" />
        <StatCard label="CUSTOMERS (UNLIMITED)" value={`${countOf('CUSTOMER')} / ∞`} color="#059669" />
      </div>
      {plainCount > 0 && (
        <div style={{ background: '#fef3c7', border: '1px solid #fcd34d', borderRadius: 8, padding: '10px 14px', fontSize: 13 }}>
          🔓 {plainCount} பயனரின் Password இன்னும் சாதாரண எழுத்தாகவே சேமிக்கப்பட்டுள்ளது (அவர்கள் அடுத்த முறை Login செய்யும்போது தானாகப் பாதுகாப்பாகும்).
          <div style={{ marginTop: 6 }}>
            <button type="button" disabled={hashing} onClick={hashAll} style={styles.primaryBtn}>{hashing ? '...' : '🔒 எல்லோரையும் இப்போதே பாதுகாப்பாக்கு'}</button>
            <div style={{ fontSize: 11, color: '#92400e', marginTop: 4 }}>⚠️ இதன் பிறகு Admin-ஆலும் யாருடைய Password-ஐயும் பார்க்க முடியாது. முன்பே தேவையானவற்றைக் குறித்துக்கொள்ளுங்கள். மறந்தால் Edit மூலம் புதிய Password அமைக்கலாம்; Login தொடர்ந்து அதே Password-ல் வேலை செய்யும்.</div>
          </div>
        </div>
      )}

      <div style={styles.card}>
        <h4 style={{ margin: '0 0 14px 0', color: '#0f172a' }}>➕ Create New User Login</h4>
        <form onSubmit={handleAddUser} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px' }}>
          <input type="text" placeholder="Full Name / Shop Name" value={fullName} onChange={e => setFullName(e.target.value)} style={styles.input} />
          <input type="text" placeholder="Mobile Number (Username)" value={mobile} onChange={e => setMobile(e.target.value)} style={styles.input} />
          <input type="text" autoComplete="off" placeholder="Password (குறைந்தது 8 எழுத்து)" value={password} onChange={e => setPassword(e.target.value)} style={styles.input} />
          <select value={role} onChange={e => setRole(e.target.value as UserRole)} style={styles.input}>
            <option value="OFFICE">OFFICE (Max 5)</option>
            <option value="SALESMAN">SALESMAN (Max 5)</option>
            <option value="CUSTOMER">CUSTOMER (Unlimited)</option>
            <option value="SHOWROOM">SHOWROOM (ஒரு Showroom-க்கு ஒரு Login)</option>
            <option value="ADMIN">ADMIN (Max 1)</option>
          </select>
          {role === 'SHOWROOM' && <input type="text" placeholder="Showroom பெயர் (Stock-ல் உள்ளபடி)" value={showroomName} onChange={e => setShowroomName(e.target.value)} style={styles.input} />}
          {role === 'CUSTOMER' && <input type="text" placeholder="Party பெயர் (Order போட — Party Master-ல் உள்ளபடி; விருப்பம்)" value={partyName} onChange={e => setPartyName(e.target.value)} style={styles.input} />}
          <button type="submit" disabled={saving} style={styles.primaryBtn}>{saving ? 'Saving...' : '+ Add User'}</button>
        </form>
      </div>

      {rightsTarget && (
        <div style={{ ...styles.card, border: '2px solid #2563eb', background: '#f8fafc' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: '10px' }}>
            <h4 style={{ margin: 0, color: '#0f172a' }}>🔐 Menu Rights: <span style={{ color: '#2563eb' }}>{rightsTarget.full_name}</span> ({normalizeRole(rightsTarget.role)})</h4>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button type="button" onClick={() => setSelectedRights(ALL_MENU_KEYS.filter(k => !ADMIN_ONLY_MENUS.includes(k)))} style={{ ...styles.secondaryBtn, padding: '5px 10px', fontSize: '12px' }}>Select All</button>
              <button type="button" onClick={() => setSelectedRights(getDefaultMenusForRole(normalizeRole(rightsTarget.role)))} style={{ ...styles.secondaryBtn, padding: '5px 10px', fontSize: '12px' }}>Role Default</button>
            </div>
          </div>
          {/* every menu of the app, grouped like the side menu – a menu added in constants.ts shows up here by itself */}
          {(['main', 'entry', 'report', 'admin'] as MenuGroup[]).map(g => {
            const items = MENU_ITEMS.filter(m => (MENU_GROUP[m.key] || 'admin') === g);
            if (items.length === 0) return null;
            const grantable = items.filter(m => !ADMIN_ONLY_MENUS.includes(m.key)).map(m => m.key);
            const allOn = grantable.every(k => selectedRights.includes(k));
            return (
              <div key={g} style={{ marginBottom: '14px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
                  <b style={{ fontSize: '12px', letterSpacing: '1px', color: '#475569' }}>{GROUP_TITLE[g] || '🏠 MAIN'}</b>
                  <button type="button" onClick={() => setSelectedRights(prev => allOn ? prev.filter(k => !grantable.includes(k)) : Array.from(new Set([...prev, ...grantable])))} style={{ ...styles.secondaryBtn, padding: '2px 8px', fontSize: '11px' }}>{allOn ? 'எல்லாம் நீக்கு' : 'எல்லாம் தேர்வு'}</button>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: '10px' }}>
                  {items.map(m => {
                    const locked = ADMIN_ONLY_MENUS.includes(m.key);
                    const checked = !locked && selectedRights.includes(m.key);
                    return (
                      <label key={m.key} title={locked ? 'இது Admin-க்கு மட்டுமே (பாதுகாப்புக்காக)' : ''} style={{ display: 'flex', alignItems: 'center', gap: '8px', background: locked ? '#f1f5f9' : 'white', padding: '10px 12px', borderRadius: '8px', border: checked ? '1px solid #2563eb' : '1px solid #cbd5e1', cursor: locked ? 'not-allowed' : 'pointer', fontSize: '13px', fontWeight: checked ? 'bold' : 'normal', opacity: locked ? 0.6 : 1 }}>
                        <input type="checkbox" checked={checked} disabled={locked} onChange={() => toggleRight(m.key)} />
                        {m.label}{locked ? ' 🔒' : ''}
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => handleSaveRights(rightsTarget.id)} disabled={savingRights} style={styles.successBtn}>{savingRights ? 'Saving Rights...' : '💾 Save User Rights'}</button>
            <button type="button" onClick={() => setRightsUserId(null)} style={styles.secondaryBtn}>Cancel</button>
          </div>
        </div>
      )}

      <div style={styles.card}>
        <h4 style={{ margin: '0 0 14px 0', color: '#0f172a' }}>👥 Active Users & Rights</h4>
        <TableWrap minWidth={760}>
          <thead>
            <tr style={{ background: '#0f172a', color: 'white' }}>
              <th style={styles.thSub}>Name</th>
              <th style={styles.thSub}>Mobile (Username)</th>
              <th style={styles.thSub}>Password</th>
              <th style={styles.thSub}>Role</th>
              <th style={styles.thSub}>Allowed Menus</th>
              <th style={{ ...styles.thSub, textAlign: 'center', width: '230px' }}>Action</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u, idx) => {
              const isEditing = editingId === u.id;
              const r = normalizeRole(u.role);
              const isSelf = u.id === currentUser?.id;
              return (
                <tr key={u.id ?? idx} style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={styles.td}>{isEditing ? <input type="text" value={editName} onChange={e => setEditName(e.target.value)} style={styles.tblInput} /> : <strong>{u.full_name}</strong>}</td>
                  <td style={styles.td}>{isEditing ? <input type="text" value={editMobile} onChange={e => setEditMobile(e.target.value)} style={styles.tblInput} /> : u.mobile_number}</td>
                  <td style={styles.td}>
                    {isEditing ? <input type="text" placeholder="புதிய Password (காலி = மாற்றம் இல்லை)" value={editPassword} onChange={e => setEditPassword(e.target.value)} style={styles.tblInput} /> : (
                      <span style={{ display: 'inline-flex', gap: '6px', alignItems: 'center' }}>
                        {isHashed(u.password) ? <span title="பாதுகாப்பாக்கப்பட்டது — Password-ஐப் பார்க்க முடியாது. மறந்தால் Edit-ல் புதிய Password அமைக்கவும்">🔒 ••••••</span> : (
                          <>
                            <code>{revealed[u.id] ? u.password : '••••••'}</code>
                            <button type="button" onClick={() => setRevealed(prev => ({ ...prev, [u.id]: !prev[u.id] }))} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '14px' }} title="Show / Hide">{revealed[u.id] ? '🙈' : '👁️'}</button>
                          </>
                        )}
                      </span>
                    )}
                  </td>
                  <td style={styles.td}>
                    {isEditing ? (
                      <select value={editRole} onChange={e => setEditRole(e.target.value as UserRole)} disabled={isSelf} style={styles.tblInput}>
                        <option value="ADMIN">ADMIN</option><option value="OFFICE">OFFICE</option><option value="SALESMAN">SALESMAN</option><option value="CUSTOMER">CUSTOMER</option><option value="SHOWROOM">SHOWROOM</option>
                      </select>
                    ) : null}
                    {isEditing && editRole === 'SHOWROOM' ? (
                      <input value={editShowroom} placeholder="Showroom பெயர்" onChange={e => setEditShowroom(e.target.value)} style={{ ...styles.tblInput, marginTop: 4 }} />
                    ) : null}
                    {isEditing && editRole === 'CUSTOMER' ? (
                      <input value={editParty} placeholder="Party பெயர் (Order போட)" onChange={e => setEditParty(e.target.value)} style={{ ...styles.tblInput, marginTop: 4 }} />
                    ) : null}
                    {isEditing ? null : (
                      <span style={{ padding: '3px 10px', borderRadius: '12px', fontSize: '11px', fontWeight: 'bold', background: r === 'ADMIN' ? '#fee2e2' : r === 'OFFICE' ? '#dbeafe' : r === 'SALESMAN' ? '#fef3c7' : r === 'SHOWROOM' ? '#ede9fe' : '#dcfce7', color: r === 'ADMIN' ? '#b91c1c' : r === 'OFFICE' ? '#1d4ed8' : r === 'SALESMAN' ? '#b45309' : r === 'SHOWROOM' ? '#6d28d9' : '#15803d' }}>{r === 'SHOWROOM' ? `SHOWROOM — ${u.showroom}` : r === 'CUSTOMER' && u.party ? `CUSTOMER — ${u.party}` : r}</span>
                    )}
                  </td>
                  <td style={styles.td}><span style={{ fontSize: '12px', color: '#334155', fontWeight: 'bold' }}>{getEffectiveMenus(u).length} / {ALL_MENU_KEYS.length} Menus</span></td>
                  <td style={{ ...styles.td, textAlign: 'center' }}>
                    {isEditing ? (
                      <div style={{ display: 'flex', gap: '6px', justifyContent: 'center' }}>
                        <button type="button" onClick={() => handleSaveEdit(u)} disabled={updatingId === u.id} style={{ background: '#059669', color: 'white', border: 'none', padding: '4px 10px', borderRadius: '6px', cursor: 'pointer', fontSize: '12px', fontWeight: 'bold' }}>{updatingId === u.id ? '...' : 'Save'}</button>
                        <button type="button" onClick={() => setEditingId(null)} style={{ background: '#e2e8f0', color: '#334155', border: 'none', padding: '4px 10px', borderRadius: '6px', cursor: 'pointer', fontSize: '12px', fontWeight: 'bold' }}>Cancel</button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', gap: '5px', justifyContent: 'center', flexWrap: 'wrap' }}>
                        <button type="button" onClick={() => openRights(u)} style={smallBtn('#eef2ff', '#4338ca', '#a5b4fc')}>🔐 Rights</button>
                        <button type="button" onClick={() => startEdit(u)} style={smallBtn('#dbeafe', '#1d4ed8', '#93c5fd')}>✏️ Edit</button>
                        {!isSelf && <button type="button" onClick={() => handleDelete(u)} style={smallBtn('#fee2e2', '#dc2626', '#fca5a5')}>Delete</button>}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </TableWrap>
      </div>
    </div>
  );
}

'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { createClientComponentClient } from '@/lib/supabase-browser';
import { useRouter } from 'next/navigation';

type Company = { code: string; name: string; market?: 'KR' | 'US' };

type FavoriteStock = {
  id: number;
  company_code: string;
  company_name: string;
  group_name: string;
  created_at: string;
};

const DEFAULT_GROUP = '기본 그룹';
const BUY_CANDIDATE_GROUP_PATTERN = /^(\d{6})\s+매수후보$/;

function getBuyCandidateDateKey(group: string) {
  return group.match(BUY_CANDIDATE_GROUP_PATTERN)?.[1] ?? null;
}

function sortGroups(groups: string[], preferredOrder: string[] = []) {
  const source = [
    DEFAULT_GROUP,
    ...preferredOrder,
    ...groups,
  ];
  const uniqueGroups = Array.from(new Set(source.filter(Boolean)));
  const datedBuyCandidateGroups = uniqueGroups
    .filter((group) => getBuyCandidateDateKey(group) !== null)
    .sort((a, b) => getBuyCandidateDateKey(b)!.localeCompare(getBuyCandidateDateKey(a)!));
  const otherGroups = uniqueGroups
    .filter((group) => group !== DEFAULT_GROUP && getBuyCandidateDateKey(group) === null);

  if (preferredOrder.length === 0) {
    otherGroups.sort((a, b) => a.localeCompare(b, 'ko-KR'));
  }

  return [DEFAULT_GROUP, ...datedBuyCandidateGroups, ...otherGroups];
}

export default function FavoritesPage() {
  const supabase = createClientComponentClient();
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [favorites, setFavorites] = useState<FavoriteStock[]>([]);
  const [groups, setGroups] = useState<string[]>([DEFAULT_GROUP]);
  const [selectedGroup, setSelectedGroup] = useState<string>(DEFAULT_GROUP);

  // 드래그 앤 드롭 상태 (그룹)
  const [dragItem, setDragItem] = useState<number | null>(null);
  const [dragOverItem, setDragOverItem] = useState<number | null>(null);

  // 드래그 앤 드롭 상태 (종목)
  const [dragStockItem, setDragStockItem] = useState<number | null>(null);
  const [dragStockOverItem, setDragStockOverItem] = useState<number | null>(null);
  const [lastUpdate, setLastUpdate] = useState(0);

  // 종목 검색 관련
  const [companyList, setCompanyList] = useState<Company[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [filteredCompanies, setFilteredCompanies] = useState<Company[]>([]);
  const [usError, setUsError] = useState(false);

  // 그룹 생성 관련
  const [isAddingGroup, setIsAddingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');

  // 초기 데이터 로드
  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        alert('로그인이 필요합니다.');
        router.push('/login');
        return;
      }

      // 1. 관심 종목 가져오기
      const { data: favData, error: favError } = await supabase
        .from('user_favorite_stocks')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false });

      if (favError) throw favError;

      if (favData) {
        setFavorites(favData);
        
        // 그룹 목록 추출
        const uniqueGroups = Array.from(new Set(favData.map(f => f.group_name || DEFAULT_GROUP)));
        if (!uniqueGroups.includes(DEFAULT_GROUP)) uniqueGroups.unshift(DEFAULT_GROUP);
        
        // LocalStorage에서 순서 불러오기
        const savedOrder = localStorage.getItem('groupOrder');
        if (savedOrder) {
            const parsedOrder = JSON.parse(savedOrder);
            const order = Array.isArray(parsedOrder)
              ? parsedOrder.filter((group): group is string => typeof group === 'string')
              : [];
            setGroups(sortGroups(uniqueGroups, order));
        } else {
            setGroups(sortGroups(uniqueGroups));
        }
      }

      // 2. 전체 종목 리스트 가져오기 (검색용)
      const { data: compData, error: compError } = await supabase
        .from('companies')
        .select('code, name')
        .order('name');
      
      if (compError) throw compError;
      if (compData) setCompanyList(compData);

    } catch (e) {
      console.error(e);
      alert('데이터를 불러오는 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  }, [supabase, router]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const q = searchQuery.trim().toUpperCase();
    const domestic = q ? companyList.filter(c =>
      c.name.toUpperCase().includes(q) || c.code.toUpperCase().includes(q)
    ) : [];
    const rank = (c: Company) => {
      const code = c.code.toUpperCase();
      const name = c.name.toUpperCase();
      if (code === q || name === q) return 0;
      return code.startsWith(q) || name.startsWith(q) ? 1 : 2;
    };
    const sorted = (rows: Company[]) => rows.sort((a, b) => rank(a) - rank(b));
    setFilteredCompanies(sorted(domestic).slice(0, 50));
    setUsError(false);
    if (!/[A-Z]/.test(q)) return;

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch('/api/us-equities/search?q=' + encodeURIComponent(q) + '&limit=25', {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error('US search failed');
        const { rows }: { rows: Company[] } = await response.json();
        if (!controller.signal.aborted) {
          setFilteredCompanies(sorted([...domestic.slice(0, 50 - rows.length), ...rows]));
        }
      } catch {
        if (!controller.signal.aborted) setUsError(true);
      }
    }, 220);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery, companyList]);

  // --- Drag and Drop Handlers ---
  const handleDragStart = (e: React.DragEvent, index: number) => {
      setDragItem(index);
      e.dataTransfer.effectAllowed = "move";
  };

  const handleDragEnter = (e: React.DragEvent, index: number) => {
      setDragOverItem(index);
  };

  const handleDragEnd = () => {
      const _dragItem = dragItem;
      const _dragOverItem = dragOverItem;

      if (_dragItem === null || _dragOverItem === null || _dragItem === _dragOverItem) {
          setDragItem(null);
          setDragOverItem(null);
          return;
      }

      // 기본 그룹(인덱스 0)은 이동 불가 및 그 자리로 이동 불가
      if (_dragItem === 0 || _dragOverItem === 0) {
          setDragItem(null);
          setDragOverItem(null);
          return;
      }

      const newGroups = [...groups];
      const draggedGroupContent = newGroups[_dragItem];

      newGroups.splice(_dragItem, 1);
      newGroups.splice(_dragOverItem, 0, draggedGroupContent);
      const sortedGroups = sortGroups(newGroups, newGroups);

      setDragItem(null);
      setDragOverItem(null);
      setGroups(sortedGroups);
      
      // 순서 저장
      localStorage.setItem('groupOrder', JSON.stringify(sortedGroups));
  };

  const handleStockDragStart = (e: React.DragEvent, index: number) => {
      setDragStockItem(index);
      e.dataTransfer.effectAllowed = "move";
  };

  const handleStockDragEnter = (e: React.DragEvent, index: number) => {
      setDragStockOverItem(index);
  };

  const handleStockDragEnd = () => {
      const _dragItem = dragStockItem;
      const _dragOverItem = dragStockOverItem;

      if (_dragItem === null || _dragOverItem === null || _dragItem === _dragOverItem) {
          setDragStockItem(null);
          setDragStockOverItem(null);
          return;
      }

      // 현재 그룹의 종목들 복사 (상태 업데이트를 위해 전체 favorites에서 필터링된 것이 아니라, 현재 보여지는 순서 기준)
      const currentGroupFavs = [...currentGroupFavorites];
      const draggedItemContent = currentGroupFavs[_dragItem];

      currentGroupFavs.splice(_dragItem, 1);
      currentGroupFavs.splice(_dragOverItem, 0, draggedItemContent);

      // 전체 favorites 업데이트: 순서 변경을 반영하려면 정렬 기준이 필요하지만, 
      // 여기서는 UI 상의 순서만 로컬 스토리지에 저장하고, favorites 배열 자체는 건드리지 않거나, 
      // 로컬 스토리지 순서를 기준으로 favorites를 정렬해서 보여주는 방식을 사용해야 함.
      
      // 순서 코드 저장 (ID 대신 company_code 사용)
      const newOrder = currentGroupFavs.map(f => f.company_code);
      localStorage.setItem(`stockOrder_${selectedGroup}`, JSON.stringify(newOrder));
      
      setLastUpdate(prev => prev + 1);
      setDragStockItem(null);
      setDragStockOverItem(null);
  };


  // --- Actions ---

  // 1. 그룹 추가 (UI 상태만 업데이트, 실제 DB 저장은 종목 추가 시)
  const handleAddGroup = () => {
    if (!newGroupName.trim()) return;
    if (groups.includes(newGroupName.trim())) {
      alert('이미 존재하는 그룹입니다.');
      return;
    }
    const newGroups = sortGroups([...groups, newGroupName.trim()], groups);
    setGroups(newGroups);
    localStorage.setItem('groupOrder', JSON.stringify(newGroups));
    
    setSelectedGroup(newGroupName.trim());
    setNewGroupName('');
    setIsAddingGroup(false);
  };

  // 2. 그룹 삭제
  const handleDeleteGroup = async (groupName: string) => {
    if (groupName === DEFAULT_GROUP) {
      alert('기본 그룹은 삭제할 수 없습니다.');
      return;
    }
    if (!confirm(`'${groupName}' 그룹과 포함된 모든 종목을 삭제하시겠습니까?`)) return;

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { error } = await supabase
      .from('user_favorite_stocks')
      .delete()
      .eq('user_id', user.id)
      .eq('group_name', groupName);

    if (error) {
      console.error(error);
      alert('삭제 실패');
      return;
    }

    // trading_candidates 테이블에서도 해당 그룹 삭제
    await supabase
      .from('trading_candidates')
      .delete()
      .eq('user_id', user.id)
      .eq('group_name', groupName);

    // UI 업데이트
    const newGroups = sortGroups(groups.filter(g => g !== groupName), groups.filter(g => g !== groupName));
    setGroups(newGroups);
    localStorage.setItem('groupOrder', JSON.stringify(newGroups));

    setFavorites(prev => prev.filter(f => f.group_name !== groupName));
    setSelectedGroup(DEFAULT_GROUP);
  };

  // 3. 종목 추가
  const handleAddStock = async (company: Company) => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    // 이미 그룹에 있는지 확인
    const exists = favorites.some(f => f.company_code === company.code && f.group_name === selectedGroup);
    if (exists) {
      alert('이미 해당 그룹에 등록된 종목입니다.');
      setSearchQuery('');
      return;
    }

    const { data, error } = await supabase
      .from('user_favorite_stocks')
      .insert({
        user_id: user.id,
        company_code: company.code,
        company_name: company.name,
        group_name: selectedGroup
      })
      .select()
      .single();

    if (error) {
      console.error(error);
      alert('추가 실패');
      return;
    }

    if (data) {
      setFavorites(prev => [data, ...prev]);
      setSearchQuery('');
    }
  };

  // 4. 종목 삭제
  const handleRemoveStock = async (id: number) => {
    if (!confirm('정말 삭제하시겠습니까?')) return;

    const { error } = await supabase
      .from('user_favorite_stocks')
      .delete()
      .eq('id', id);

    if (error) {
      console.error(error);
      alert('삭제 실패');
      return;
    }

    setFavorites(prev => prev.filter(f => f.id !== id));
  };

  // 5. 종목 이동 (다른 그룹으로)
  const handleMoveStock = async (fav: FavoriteStock, targetGroup: string) => {
    if (fav.group_name === targetGroup) return;

    // 이동할 그룹에 이미 있는지 확인
    const exists = favorites.some(f => f.company_code === fav.company_code && f.group_name === targetGroup);
    if (exists) {
        alert(`'${targetGroup}' 그룹에 이미 존재하는 종목입니다.`);
        return;
    }

    const { error } = await supabase
        .from('user_favorite_stocks')
        .update({ group_name: targetGroup })
        .eq('id', fav.id);
    
    if (error) {
        console.error(error);
        alert('이동 실패');
        return;
    }

    setFavorites(prev => prev.map(f => f.id === fav.id ? { ...f, group_name: targetGroup } : f));
  };

  // 현재 선택된 그룹의 종목들 (정렬 적용)
  const currentGroupFavorites = useMemo(() => {
    const filtered = favorites.filter(f => f.group_name === selectedGroup);
    
    if (typeof window === 'undefined') return filtered;

    const savedOrderJson = localStorage.getItem(`stockOrder_${selectedGroup}`);
    if (!savedOrderJson) return filtered;

    try {
        const orderCodes: string[] = JSON.parse(savedOrderJson);
        return filtered.sort((a, b) => {
            const indexA = orderCodes.indexOf(a.company_code);
            const indexB = orderCodes.indexOf(b.company_code);
            if (indexA !== -1 && indexB !== -1) return indexA - indexB;
            if (indexA !== -1) return -1;
            if (indexB !== -1) return 1;
            return 0; 
        });
    } catch (e) {
        return filtered;
    }
  }, [favorites, selectedGroup, lastUpdate]);

  if (loading) return <div className="p-8 text-center text-[var(--text-muted)]">로딩 중...</div>;

  return (
    <div className="flex h-full overflow-hidden px-4 py-4 lg:px-8 lg:py-6">
      <div className="flex min-h-0 w-full gap-4">
      <div className="app-card-strong flex w-80 flex-col overflow-hidden">
        <div className="border-b border-[var(--border)] px-6 py-5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--text-subtle)]">Favorites</p>
          <h2 className="mt-2 text-xl font-semibold text-slate-950">관심 그룹</h2>
          <p className="mt-1 text-sm text-[var(--text-muted)]">그룹을 선택하여 관리하세요.</p>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {groups.map((group, index) => (
            <div 
              key={group}
              draggable={group !== DEFAULT_GROUP}
              onDragStart={(e) => handleDragStart(e, index)}
              onDragEnter={(e) => handleDragEnter(e, index)}
              onDragEnd={handleDragEnd}
              onDragOver={(e) => e.preventDefault()}
              onClick={() => setSelectedGroup(group)}
              className={`
                group flex items-center justify-between p-3 rounded-2xl cursor-pointer transition-all border select-none
                ${selectedGroup === group 
                  ? 'bg-[var(--surface-accent)] border-[var(--primary-soft)] shadow-[var(--shadow-sm)]' 
                  : 'bg-white border-transparent hover:bg-[var(--surface-muted)] hover:border-[var(--border)]'}
                ${dragItem === index ? 'opacity-50 bg-[var(--surface-muted)] border-dashed border-[var(--border-strong)]' : ''}
                ${dragOverItem === index && dragItem !== index ? 'border-t-2 border-[var(--primary)]' : ''}
              `}
            >
              <div className="flex items-center gap-3">
                <span className={`text-xl ${group !== DEFAULT_GROUP ? 'cursor-grab active:cursor-grabbing' : ''}`}>
                    {group === DEFAULT_GROUP ? '⭐' : '📁'}
                </span>
                <span className={`font-semibold ${selectedGroup === group ? 'text-[var(--primary-strong)]' : 'text-[var(--text-muted)]'}`}>
                  {group}
                </span>
                <span className="text-xs px-2 py-0.5 bg-[var(--surface-muted)] rounded-full text-[var(--text-muted)]">
                  {favorites.filter(f => f.group_name === group).length}
                </span>
              </div>

              {group !== DEFAULT_GROUP && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDeleteGroup(group);
                  }}
                  className="opacity-0 group-hover:opacity-100 p-1.5 text-[var(--text-subtle)] hover:text-red-500 hover:bg-red-50 rounded-xl transition-all"
                  title="그룹 삭제"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                </button>
              )}
            </div>
          ))}

          {/* 그룹 추가 입력창 */}
          {isAddingGroup ? (
            <div className="p-3 bg-[var(--surface-muted)] rounded-2xl border border-[var(--primary-soft)]">
              <input
                type="text"
                autoFocus
                placeholder="새 그룹 이름"
                className="app-input mb-2 text-sm"
                value={newGroupName}
                onChange={e => setNewGroupName(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleAddGroup()}
              />
              <div className="flex gap-2 justify-end">
                <button 
                  onClick={() => setIsAddingGroup(false)}
                  className="px-3 py-1.5 text-xs text-[var(--text-muted)] hover:bg-white rounded-xl"
                >
                  취소
                </button>
                <button 
                  onClick={handleAddGroup}
                  className="px-3 py-1.5 text-xs bg-slate-950 text-white rounded-xl hover:bg-slate-800 font-semibold"
                >
                  확인
                </button>
              </div>
            </div>
          ) : (
            <button
              onClick={() => setIsAddingGroup(true)}
              className="w-full py-3 border-2 border-dashed border-[var(--border)] rounded-2xl text-[var(--text-subtle)] hover:border-[var(--primary-soft)] hover:text-[var(--primary)] hover:bg-[var(--surface-accent)] transition-all flex items-center justify-center gap-2 font-semibold text-sm"
            >
              + 새 그룹 추가
            </button>
          )}
        </div>
      </div>

      <div className="app-card-strong flex-1 flex flex-col min-w-0">
        <div className="p-8 pb-4 border-b border-[var(--border)]">
          <div className="flex items-center justify-between mb-6">
             <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--text-subtle)]">Group View</p>
                <h1 className="text-3xl font-semibold text-slate-950 mb-2 mt-2">{selectedGroup}</h1>
                <p className="text-[var(--text-muted)]">
                    총 <span className="font-semibold text-[var(--primary)]">{currentGroupFavorites.length}</span>개의 종목이 등록되어 있습니다.
                </p>
             </div>
             
             {/* 종목 검색 및 추가 */}
             <div className="relative w-96">
                <div className="relative">
                    <input
                        type="text"
                        placeholder="한국·미국 종목명, 코드 또는 티커 검색"
                        className="w-full pl-10 pr-4 py-3 rounded-2xl border border-[var(--border)] shadow-[var(--shadow-sm)] focus:outline-none focus:ring-4 focus:ring-blue-100 focus:border-[var(--primary)] transition-all bg-white"
                        value={searchQuery}
                        onChange={e => setSearchQuery(e.target.value)}
                    />
                    <span className="absolute left-3.5 top-3.5 text-[var(--text-subtle)]">🔍</span>
                </div>

                {/* 검색 결과 드롭다운 */}
                {(usError || filteredCompanies.length > 0) && (
                    <div className="absolute z-50 w-full mt-2 bg-white rounded-2xl shadow-[var(--shadow-md)] border border-[var(--border)] max-h-80 overflow-y-auto">
                        {usError && <p role="alert" className="px-4 py-2 text-xs text-rose-600">미국 종목을 불러오지 못했습니다.</p>}
                        {filteredCompanies.map(company => (
                            <div
                                key={company.market + ':' + company.code}
                                onClick={() => handleAddStock(company)}
                                className="px-4 py-3 hover:bg-[var(--surface-accent)] cursor-pointer border-b border-[var(--surface-muted)] last:border-none flex justify-between items-center group"
                            >
                                <div>
                                    <div className="font-semibold text-slate-900">{company.name}</div>
                                    <div className="text-xs text-[var(--text-subtle)]">{company.market === 'US' ? '미국' : '한국'} · {company.code}</div>
                                </div>
                                <span className="text-[var(--primary)] font-semibold text-sm opacity-0 group-hover:opacity-100 transition-opacity">
                                    + 추가
                                </span>
                            </div>
                        ))}
                    </div>
                )}
             </div>
          </div>
        </div>

        {/* 종목 리스트 */}
        <div className="flex-1 overflow-y-auto px-8 pb-8 pt-6">
            {currentGroupFavorites.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {currentGroupFavorites.map((fav, index) => (
                        <div 
                            key={fav.id} 
                            draggable
                            onDragStart={(e) => handleStockDragStart(e, index)}
                            onDragEnter={(e) => handleStockDragEnter(e, index)}
                            onDragEnd={handleStockDragEnd}
                            onDragOver={(e) => e.preventDefault()}
                            className={`
                                bg-white p-3 rounded-2xl border border-[var(--border)] shadow-[var(--shadow-sm)] hover:shadow-[var(--shadow-md)] hover:border-[var(--border-strong)] transition-all flex items-center justify-between cursor-move
                                ${dragStockItem === index ? 'opacity-50 border-dashed border-[var(--border-strong)]' : ''}
                                ${dragStockOverItem === index && dragStockItem !== index ? 'border-t-4 border-[var(--primary)]' : ''}
                            `}
                        >
                            <div className="flex items-baseline gap-2">
                                <span className="text-sm text-[var(--primary)] font-semibold w-5 text-center">{index + 1}</span>
                                <span className="font-semibold text-base text-slate-900">{fav.company_name}</span>
                                <span className="text-xs font-mono text-[var(--text-muted)]">{fav.company_code}</span>
                            </div>
                            <button 
                                onClick={(e) => {
                                    e.stopPropagation();
                                    handleRemoveStock(fav.id);
                                }}
                                className="p-1.5 text-[var(--text-subtle)] hover:text-red-500 hover:bg-red-50 rounded-xl transition-colors cursor-pointer"
                                title="종목 삭제"
                                onMouseDown={(e) => e.stopPropagation()}
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                            </button>
                        </div>
                    ))}
                </div>
            ) : (
                <div className="h-full flex flex-col items-center justify-center text-[var(--text-subtle)]">
                    <div className="w-16 h-16 bg-[var(--surface-muted)] rounded-full flex items-center justify-center text-2xl mb-4">
                        ⭐
                    </div>
                    <p className="font-semibold text-lg text-slate-700">등록된 종목이 없습니다.</p>
                    <p className="text-sm mt-1">우측 상단 검색창을 통해 관심 종목을 추가해보세요.</p>
                </div>
            )}
        </div>
      </div>
      </div>
    </div>
  );
}

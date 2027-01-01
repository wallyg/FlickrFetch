import React, { useState } from 'react'
import { tabMark } from '../ui/kit'
import DiscoverPeople from '../components/DiscoverPeople'
import DiscoverGroups from '../components/DiscoverGroups'
import DiscoverExplore from '../components/DiscoverExplore'
import FreeAccountBanner from '../components/FreeAccountBanner'
import { FLICKR_NOTICE } from '../../shared/flickrRules'

type DiscoverTab = 'people' | 'groups' | 'explore'

export default function DiscoverPage({ isActive, isPro }: { isActive: boolean; isPro: boolean | undefined }): React.JSX.Element {
  const [tab, setTab] = useState<DiscoverTab>('people')
  const [peopleVisited, setPeopleVisited] = useState(false)
  const [groupsVisited, setGroupsVisited] = useState(false)
  const [exploreVisited, setExploreVisited] = useState(false)

  const handleTabClick = (t: DiscoverTab): void => {
    setTab(t)
    if (t === 'people') setPeopleVisited(true)
    if (t === 'groups') setGroupsVisited(true)
    if (t === 'explore') setExploreVisited(true)
  }

  return (
    <div style={s.wrapper}>
      <FreeAccountBanner kind="discover" isPro={isPro} />
      <div style={s.tabBar}>
        <div style={s.tabGroup}>
          {(['people', 'groups', 'explore'] as DiscoverTab[]).map(t => (
            <button
              key={t}
              style={{ ...s.tab, ...(tab === t ? s.tabActive : {}) }}
              onClick={() => handleTabClick(t)}
            >
              {t.charAt(0).toUpperCase() + t.slice(1)}
            </button>
          ))}
        </div>
        {/* Here rather than at the foot of a page that keeps growing, so it is on every Discover screen (#632) */}
        <span style={s.notice}>{FLICKR_NOTICE}</span>
      </div>

      <div style={s.content}>
        {/* Mount and unmount People lazily — keep alive once visited */}
        {(tab === 'people' || peopleVisited) && (
          <div style={tab === 'people' ? s.paneVisible : s.paneHidden}>
            <DiscoverPeople isActive={isActive} findActive={isActive && tab === 'people'} />
          </div>
        )}
        {(tab === 'groups' || groupsVisited) && (
          <div style={tab === 'groups' ? s.paneVisible : s.paneHidden}>
            <DiscoverGroups findActive={isActive && tab === 'groups'} />
          </div>
        )}
        {(tab === 'explore' || exploreVisited) && (
          <div style={tab === 'explore' ? s.paneVisible : s.paneHidden}>
            <DiscoverExplore />
          </div>
        )}
      </div>
    </div>
  )
}

const s: Record<string, React.CSSProperties> = {
  wrapper: { display: 'flex', flexDirection: 'column', flex: 1, overflow: 'hidden' },
  tabBar: {
    display: 'flex', alignItems: 'center',
    paddingLeft: '24px', paddingRight: '16px',
    borderBottom: '1px solid var(--ff-border)',
    background: 'var(--ff-surface)',
    flexShrink: 0,
  },
  tabGroup: { display: 'flex', gap: '0', flexShrink: 0 },
  notice: { marginLeft: 'auto', paddingLeft: 16, minWidth: 0, textAlign: 'right', fontSize: 12, lineHeight: 1.3, color: 'var(--ff-text-secondary)' },
  tab: {
    ...tabMark,
    background: 'none', border: 'none', borderBottom: '2px solid transparent',
    padding: '8px 16px', cursor: 'pointer', fontSize: '14px', fontWeight: 400,
    color: 'var(--ff-text-secondary)', marginBottom: '0px', outline: 'none',
  },
  tabActive: { borderBottom: '2px solid var(--ff-pink)', color: 'var(--ff-pink)' },
  content: { flex: 1, overflowY: 'auto', position: 'relative' },
  paneVisible: { display: 'block' },
  paneHidden: { display: 'none' },
}

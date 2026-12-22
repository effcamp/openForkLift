// A food's own pictures (docs/design/FOOD_DETAILS.md): the small ones in a row, one of them full screen,
// where a tap brings the small print closer, and the two ways to add one. A photo is made small before
// anything of it is kept (store/useFoodDetails.ts).
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { useLocation } from 'react-router-dom'
import { t } from '@forklift/core/i18n'
import { PICTURES_PER_FOOD, type ShownPicture } from '../lib/food-details.ts'
import { detailsPath } from '../lib/food-tabs.ts'
import { askPhoto, forgetScan, keptScan } from '../lib/label-scan.ts'
import { closeThenNav, nav } from '../lib/nav.ts'
import { foodDetails, useFoodDetails, useKeepsPictures } from '../store/useFoodDetails.ts'
import { useUI } from '../store/useUI.ts'
import { useMediaUrl } from './CustomMedia.tsx'
import { mediaErrorText } from './CustomMediaField.tsx'
import Icon from './Icon.tsx'
import { MediaViewer } from './MediaViewer.tsx'
import { Button } from './ui.tsx'

const small = (p: ShownPicture) => ({ ...(p.poster ?? p), food: true })

export function FoodThumb({ p }: { p: ShownPicture }) {
  const { url } = useMediaUrl(small(p))
  return url ? (
    <img className="thumb" decoding="async" draggable={false} src={url} alt="" />
  ) : (
    <span className="thumb thumb-x">
      <Icon name="image" />
    </span>
  )
}

/** The whole picture; a tap comes closer, there, and the next one goes back. */
function Big({ p, name }: { p: ShownPicture; name: string }) {
  const main = useMediaUrl({ ...p, food: true })
  const poster = useMediaUrl(small(p))
  const box = useRef<HTMLDivElement>(null)
  const [closer, setCloser] = useState<{ x: number; y: number } | null>(null)
  useLayoutEffect(() => {
    const b = box.current
    if (!b || !closer) return
    b.scrollLeft = closer.x * b.scrollWidth - b.clientWidth / 2
    b.scrollTop = closer.y * b.scrollHeight - b.clientHeight / 2
  }, [closer])
  const url = main.url ?? poster.url
  if (!url)
    return (
      <button type="button" className="fpic-none" onClick={main.load}>
        {main.status === 'loading' ? t('Loading…') : t('This picture is not here right now. Tap to try again.')}
      </button>
    )
  const tap = (e: MouseEvent<HTMLButtonElement>) => {
    if (!main.url) main.load()
    const r = e.currentTarget.getBoundingClientRect()
    // from the keyboard there is no place: the middle
    const [x, y] = e.detail ? [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height] : [0.5, 0.5]
    setCloser(c => (c ? null : { x, y }))
  }
  return (
    <div className={'fpic' + (closer ? ' closer' : '')} ref={box}>
      {!closer && <span className="fpic-hint">{t('Tap to look closer')}</span>}
      <button type="button" onClick={tap} aria-label={closer ? t('Show all of it') : t('Look closer')}>
        <img src={url} alt={name} draggable={false} decoding="async" width={p.width} height={p.height} />
      </button>
    </div>
  )
}

function Viewer({ foodId, name, index, close }: { foodId: string; name: string; index: number; close: () => void }) {
  const { pictures } = useFoodDetails(foodId)
  return (
    <MediaViewer
      list={pictures}
      index={index}
      title={t('Pictures of {0}', name)}
      ask={t('Remove this picture?')}
      onRemove={p => {
        foodDetails.removePicture(foodId, p)
        return true
      }}
      close={close}
    >
      {p => <Big key={p.hash} p={p} name={name} />}
    </MediaViewer>
  )
}

/** The way to a food's page, with the start of the note and the first picture. */
export function DetailsRow({ foodId, close }: { foodId: string; close?: () => void }) {
  const here = useLocation()
  const { note, pictures, served } = useFoodDetails(foodId)
  const [first] = pictures
  if (!served) return null
  const to = detailsPath(foodId, here.pathname + here.search)
  return (
    <button type="button" className="lrow tap fdetails" onClick={() => (close ? closeThenNav(close, to) : nav(to))}>
      {first ? <FoodThumb p={first} /> : <Icon name="note" />}
      <span className="lrow-m">
        <span className="lrow-t">{t('Details')}</span>
        <span className="lrow-s">{note ?? t('Note, pictures, package')}</span>
      </span>
      <Icon name="chevronRight" className="lrow-c" />
    </button>
  )
}

export function FoodPictures({
  foodId,
  name,
  pictures,
  typed
}: {
  foodId: string
  name: string
  pictures: ShownPicture[]
  /** the note not saved yet, kept should Android close the app behind its camera */
  typed: string | null
}) {
  const here = useLocation()
  const offered = useKeepsPictures()
  // one taken while Android had closed the app behind its camera (lib/label-scan.ts) is waiting
  const [busy, setBusy] = useState(() => !!keptScan().photo)
  const add = async (photo: File) => {
    try {
      await foodDetails.addPicture(foodId, photo)
    } catch (e) {
      const err = e as { code?: string; message?: string }
      useUI.getState().toast(err.code === 'type' ? t('That is not a photo.') : mediaErrorText(err))
    } finally {
      setBusy(false)
    }
  }
  const pickUp = useEffectEvent(() => {
    const { photo } = keptScan()
    forgetScan()
    if (photo) void add(photo)
  })
  // oxlint-disable-next-line react/set-state-in-effect -- only once that photo is in
  useEffect(() => pickUp(), [])
  const ask = async (from: 'camera' | 'files') => {
    const photo = await askPhoto(from, here.pathname + here.search, typed === null ? null : { note: typed })
    if (!photo) return
    setBusy(true)
    await add(photo)
  }
  const open = (index: number) =>
    useUI
      .getState()
      .openSheet((close: () => void) => <Viewer foodId={foodId} name={name} index={index} close={close} />, {
        kind: 'viewer'
      })
  const full = pictures.length >= PICTURES_PER_FOOD
  if (!offered && !pictures.length) return null
  return (
    <section className="fpics" aria-label={t('Pictures')}>
      {(pictures.length > 0 || busy) && (
        <div className="wmedia-grid">
          {pictures.map((p, i) => (
            <button
              key={p.hash}
              type="button"
              className="wmedia-item"
              aria-label={
                t('Picture {0} of {1}', i + 1, pictures.length) + (p.waiting ? `, ${t('Waiting to send')}` : '')
              }
              onClick={() => open(i)}
            >
              <FoodThumb p={p} />
              {p.waiting && (
                <span className="wmedia-kind">
                  <Icon name="clock" />
                </span>
              )}
            </button>
          ))}
          {busy && <output className="wmedia-item fpic-busy">{t('Loading…')}</output>}
        </div>
      )}
      {offered && !full && (
        <div className="fpics-add">
          <Button size="sm" variant="tinted" icon="camera" disabled={busy} onClick={() => void ask('camera')}>
            {t('Take a picture')}
          </Button>
          <Button size="sm" variant="tinted" icon="image" disabled={busy} onClick={() => void ask('files')}>
            {t('From gallery')}
          </Button>
        </div>
      )}
      {offered && !pictures.length && !busy && (
        <p className="muted small food-note">
          {t('The front, the label, how it is kept: it is still here once the package is gone.')}
        </p>
      )}
      {full && <p className="muted small food-note">{t('Up to {0} pictures per food.', PICTURES_PER_FOOD)}</p>}
    </section>
  )
}

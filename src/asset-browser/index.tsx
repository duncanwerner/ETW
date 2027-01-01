/* @refresh reload */
import { render } from '@solidjs/web'
import { AssetBrowser } from './AssetBrowser.tsx'
import './style.css'

render(() => <AssetBrowser />, document.getElementById('root')!)

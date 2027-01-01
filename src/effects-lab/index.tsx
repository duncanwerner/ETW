/* @refresh reload */
import { render } from '@solidjs/web'
import '../index.css'
import { EffectsLab } from './EffectsLab.tsx'
import './style.css'

render(() => <EffectsLab />, document.getElementById('root')!)

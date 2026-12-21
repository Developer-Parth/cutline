import './styles/app.css';
import { mountLanding } from './landing';

const root = document.getElementById('root');
if (root) mountLanding(root);

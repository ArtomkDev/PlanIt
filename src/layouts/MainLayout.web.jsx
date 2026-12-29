import React from 'react';
import LazyScreen from '../components/LazyScreen';

const loadMainLayout = () => import('./MainLayout.jsx');

export default function MainLayout(props) {
  return (
    <LazyScreen name="MainLayout" load={loadMainLayout} screenProps={props} allowPageReload
      onUnavailable={() => props.onStartupReady?.(true)} showLoader={!props.onStartupReady} />
  );
}

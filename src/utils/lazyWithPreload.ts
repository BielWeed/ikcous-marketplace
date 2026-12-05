import React, { lazy } from "react";
import type { ComponentType } from "react";

export interface PreloadableComponent<T extends ComponentType<any>>
  extends React.LazyExoticComponent<T> {
  preload: () => Promise<T>;
  getLoaded: () => T | null;
}

export function lazyWithPreload<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
): PreloadableComponent<T> {
  let LoadedComponent: T | null = null;
  let factoryPromise: Promise<{ default: T }> | null = null;

  const carregar = () => {
    if (LoadedComponent) {
      return Promise.resolve({ default: LoadedComponent });
    }
    if (!factoryPromise) {
      const p = factory().then(
        (module) => {
          LoadedComponent = module.default;
          return module;
        },
        (err) => {
          if (factoryPromise === p) factoryPromise = null;
          throw err;
        },
      );
      factoryPromise = p;
    }
    return factoryPromise;
  };

  const LazyComponent = lazy(carregar);

  const preload = () => carregar().then((module) => module.default);

  const getLoaded = () => LoadedComponent;

  return Object.assign(LazyComponent, { preload, getLoaded });
}

export function PreloadedOrLazy<T extends ComponentType<any>>({
  component,
  props,
  fallback,
}: {
  readonly component: any;
  readonly props: React.ComponentProps<T>;
  readonly fallback?: React.ReactNode;
}) {
  const Loaded = component.getLoaded ? component.getLoaded() : null;
  if (Loaded) {
    return React.createElement(Loaded, props);
  }
  const Lazy = component;
  if (fallback) {
    return React.createElement(
      React.Suspense,
      { fallback },
      React.createElement(Lazy, props),
    );
  }
  return React.createElement(Lazy, props);
}

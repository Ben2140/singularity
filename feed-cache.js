'use strict';

const feedCache = {
  read(key) {
    try {
      if (typeof localStorage === 'undefined') return null;
      return JSON.parse(localStorage.getItem(key));
    } catch (error) {
      console.warn('Feed cache unavailable', error);
      return null;
    }
  },
  write(key, value) {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      console.warn('Feed cache unavailable', error);
    }
  }
};

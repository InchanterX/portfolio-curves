(ns metabase.api-routes.portfolio-settings
  "The IRRBB client and API use the same environment-only flag."
  (:require
   [metabase.settings.core :refer [defsetting]]
   [metabase.util.i18n :refer [deferred-tru]]))

(defsetting portfolio-proxy-enabled
  (deferred-tru "Route portfolio calculations and reports through the Metabase server.")
  :type       :boolean
  :default    false
  :visibility :public
  :export?    false
  :setter     :none)

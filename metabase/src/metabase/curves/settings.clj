(ns metabase.curves.settings
  "Settings for the curves export API."
  (:require
   [metabase.settings.core :refer [defsetting]]
   [metabase.util.i18n :refer [deferred-tru]]))

(defsetting curves-api-key
  (deferred-tru "When set, this key is required for calls to /api/v1/curves. Send it in the X-Metabase-Apikey header.
                 Fail closed: requests are rejected while the key is unset.")
  :encryption :when-encryption-key-set
  :visibility :internal
  :export?    false)

(defsetting curves-warehouse-database
  (deferred-tru "Name of the Metabase database whose connection points at the curves warehouse.")
  :encryption :no
  :visibility :internal
  :default    "curves_db"
  :export?    false)

#include "runtime.h"
#include "std/url.h"

int main(void) {
    TSC_INIT();
    TscURLSearchParams up = tsc_search_params_parse(STR_LIT("a=1&b=2"));
    TscURLParamIter _iter_0 = tsc_search_params_iter(&up);
    TscURLParam _p_0 = {0};
    while (tsc_url_params_next(&_iter_0, &_p_0)) {
        const String k = _p_0.key;
        const String v = _p_0.value;
        tsc_out_string(k);
        tsc_out_ch(' ');
        tsc_out_string(v);
        tsc_out_ch('\n');
    }
    tsc_search_params_free(&up);
    return 0;
}

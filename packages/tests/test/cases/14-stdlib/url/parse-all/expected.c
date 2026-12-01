#include "runtime.h"
#include "std/url.h"

int main(void) {
    TSC_INIT();
    TscURL u = tsc_url_parse(STR_LIT("https://example.com/path?foo=bar#section"));
    tsc_out_string(u.protocol);
    tsc_out_ch('\n');
    tsc_out_string(u.host);
    tsc_out_ch('\n');
    tsc_out_string(u.pathname);
    tsc_out_ch('\n');
    tsc_out_string(tsc_url_search(&u));
    tsc_out_ch('\n');
    tsc_out_string(u.hash);
    tsc_out_ch('\n');
    tsc_url_free(&u);
    return 0;
}

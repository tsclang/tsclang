#include "runtime.h"
#include "std/url.h"

int main(void) {
    TSC_INIT();
    tsc_out_string(tsc_url_encode(STR_LIT("hello world")));
    tsc_out_ch('\n');
    tsc_out_string(tsc_url_encode_component(STR_LIT("a=b&c=d")));
    tsc_out_ch('\n');
    return 0;
}

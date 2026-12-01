#include "runtime.h"
#include "std/regex.h"

int main(void) {
    TSC_INIT();
    TscRegex r = tsc_regex_compile(STR_LIT("^\\d+$"));
    tsc_out_bool(tsc_regex_test(&r, STR_LIT("123")));
    tsc_out_ch('\n');
    tsc_out_bool(tsc_regex_test(&r, STR_LIT("abc")));
    tsc_out_ch('\n');
    tsc_regex_free(&r);
    return 0;
}

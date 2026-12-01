#include "runtime.h"
#include "std/regex.h"

int main(void) {
    TSC_INIT();
    TscRegex r = tsc_regex_compile(STR_LIT("hello"));
    tsc_out_bool(tsc_regex_test(&r, STR_LIT("say hello world")));
    tsc_out_ch('\n');
    tsc_regex_free(&r);
    return 0;
}

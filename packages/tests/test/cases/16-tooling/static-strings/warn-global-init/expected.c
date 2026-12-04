#include "runtime.h"

int main(void) {
    TSC_INIT();
    String lastError = tsc_string_concat(STR_LIT("cannot open: "), STR_LIT("a.txt"));
    tsc_out_string(lastError);
    tsc_out_ch('\n');
    tsc_string_release(lastError);
    return 0;
}

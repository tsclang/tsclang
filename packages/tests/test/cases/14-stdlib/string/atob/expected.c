#include "runtime.h"
#include "std/base64.h"

int main(void) {
    TSC_INIT();
    const String decoded = tsc_atob(STR_LIT("aGVsbG8="));
    (void)decoded;
    tsc_out_string(decoded);
    tsc_out_ch('\n');
    tsc_string_release(decoded);
    return 0;
}

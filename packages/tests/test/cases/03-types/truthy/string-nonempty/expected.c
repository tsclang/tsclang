#include "runtime.h"

int main(void) {
    TSC_INIT();
    String s = STR_LIT("hello");
    if (s.length > 0) {
        tsc_out_str("yes\n");
    } else {
        tsc_out_str("no\n");
    }
    tsc_string_release(s);
    return 0;
}

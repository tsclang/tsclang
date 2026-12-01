#include "runtime.h"

int main(void) {
    TSC_INIT();
    opt_string s = {true, STR_LIT("hello")};
    if (s.has_value && s.value.length > 0) {
        tsc_out_str("yes\n");
    } else {
        tsc_out_str("no\n");
    }
    return 0;
}

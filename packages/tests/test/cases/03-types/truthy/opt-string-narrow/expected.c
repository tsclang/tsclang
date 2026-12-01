#include "runtime.h"

int main(void) {
    TSC_INIT();
    opt_string s = {true, STR_LIT("hello")};
    if (s.has_value && s.value.length > 0) {
        tsc_out_string(s.value);
        tsc_out_ch('\n');
    }
    return 0;
}

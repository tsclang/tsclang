#include "runtime.h"

int main(void) {
    TSC_INIT();
    opt_string s = {true, STR_LIT("hello")};
    if (s.has_value) {
        tsc_out_string(s.value);
        tsc_out_ch('\n');
        s = (opt_string){false, 0};
    }
    tsc_out_str(s.has_value ? "some" : "null");
    tsc_out_ch('\n');
    return 0;
}

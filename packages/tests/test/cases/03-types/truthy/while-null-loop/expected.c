#include "runtime.h"

int main(void) {
    TSC_INIT();
    opt_string s = {true, STR_LIT("hi")};
    while (s.has_value && s.value.length > 0) {
        tsc_out_str(s.has_value ? s.value.data : "null");
        tsc_out_ch('\n');
        s = (opt_string){false, 0};
    }
    tsc_out_str("done\n");
    return 0;
}

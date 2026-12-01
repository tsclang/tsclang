#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("a"), STR_LIT("b"), STR_LIT("c")};
    Array_string a = {.data = _lit_0, .length = 3, .capacity = 3};
    tsc_array_reverse_string(&a);
    tsc_out_string(a.data[0]);
    tsc_out_ch('\n');
    tsc_out_string(a.data[2]);
    tsc_out_ch('\n');
    return 0;
}

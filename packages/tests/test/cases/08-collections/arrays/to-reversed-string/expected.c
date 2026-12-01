#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("a"), STR_LIT("b"), STR_LIT("c")};
    Array_string arr = {.data = _lit_0, .length = 3, .capacity = 3};
    Array_string arr2 = tsc_array_to_reversed_string(arr);
    tsc_out_string(arr2.data[0]);
    tsc_out_ch('\n');
    tsc_out_string(arr2.data[2]);
    tsc_out_ch('\n');
    return 0;
}

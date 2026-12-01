#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("banana"), STR_LIT("apple"), STR_LIT("cherry")};
    Array_string arr = {.data = _lit_0, .length = 3, .capacity = 3};
    Array_string arr2 = tsc_array_to_sorted_string(arr);
    tsc_out_string(arr2.data[0]);
    tsc_out_ch('\n');
    tsc_out_string(arr2.data[2]);
    tsc_out_ch('\n');
    return 0;
}

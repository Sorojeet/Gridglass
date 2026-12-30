"""How every query runs: with rows kept in order.

Polars' `check_order_observe` optimization removes sorts and `maintain_order` when it decides nobody can see
the order. It gets that wrong for some expressions (2.1 and 2.2: a sort before a cast to yes/no is dropped),
so a preview and a download of the same steps could list rows differently. Row order is part of our result.
"""
import polars as pl

ORDERED = pl.QueryOptFlags(check_order_observe=False)
